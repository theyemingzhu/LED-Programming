// Host side of pattern-bank-parity.mjs.
//   --ids      print every bank 2 pattern id, one per line
//   --cases    stdin lines "pattern clockMs elapsedMs count"; prints one line
//              of hex rgb for `count` lights (light i at i / (count - 1), index i)
//   --render   the card's own entry point: renderProceduralPattern by id, with
//              its checks; exits non-zero on failure
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <vector>

#include "LightweaverPatterns.h"
#include "LightweaverPatternBank.h"
#include "LightweaverSharedClock.h"

KaleidoscopeSample sampleKaleidoscope(const KaleidoscopeMappingConfig*, uint16_t) {
  return KaleidoscopeSample{};
}
namespace lightweaver {
const NativeRecipe* findNativeRecipe(const char*) { return nullptr; }
}

using namespace lightweaver;

static int fail(const char* what) { std::fprintf(stderr, "FAIL: %s\n", what); return 1; }

static int runRender() {
  constexpr uint16_t kPixels = 90;
  CRGB leds[kPixels];
  BankFrame frame;
  for (uint8_t id = 0; id < bankPatternCount(); id++) {
    const String name(bankPatternId(id));
    if (!isPatternBankPattern(name) || !isSupportedProceduralPattern(name) ||
        !isSupportedCompiledPattern(name) || !isBuiltInPatternId(name)) return fail("bank id not recognised");
    if (isSupportedPresetPattern(name)) return fail("bank id is also a preset");
    if (bankPatternIndex(name.c_str()) != id) return fail("duplicate bank id");
    // The card's render path gives exactly the engine's pixels at speed 1.
    PatternModifiers mods;
    mods.hasPatternClock = true;
    mods.patternClockMs = 754321U;
    mods.hasPatternElapsed = true;
    mods.patternElapsedMs = 754321U;
    if (!renderProceduralPattern(name, leds, kPixels, 999U, mods)) return fail("render refused");
    bankPrepare(id, 754321U, 754321U, frame);
    bool lit = false;
    for (uint16_t i = 0; i < kPixels; i++) {
      const BankRgb want = bankPixel(id, frame, float(i) / (kPixels - 1), i);
      if (leds[i].r != want.r || leds[i].g != want.g || leds[i].b != want.b) return fail("render differs from engine");
      lit = lit || want.r || want.g || want.b;
    }
    if (!lit) return fail("a pattern is fully dark");
    // A continuous zone drawn as two slices is the same picture as one run.
    CRGB sliced[kPixels];
    PatternCoordinateContext context;
    context.logicalCount = kPixels;
    context.logicalStart = 0;
    renderProceduralPattern(name, sliced, 40, 999U, mods, &context);
    context.logicalStart = 40;
    renderProceduralPattern(name, sliced + 40, kPixels - 40, 999U, mods, &context);
    for (uint16_t i = 0; i < kPixels; i++) if (sliced[i] != leds[i]) return fail("slices do not stitch");
    // Hue shift changes colour and never the brightness of the brightest channel.
    CRGB shifted[kPixels];
    mods.hueShift = 64;
    renderProceduralPattern(name, shifted, kPixels, 999U, mods);
    bool changed = false;
    for (uint16_t i = 0; i < kPixels; i++) {
      const int a = std::max({leds[i].r, leds[i].g, leds[i].b});
      const int b = std::max({shifted[i].r, shifted[i].g, shifted[i].b});
      if (std::abs(a - b) > 1) return fail("hue shift changed brightness");
      changed = changed || shifted[i] != leds[i];
    }
    if (!changed) return fail("hue shift did nothing");
    // The clock wrapping (49.7 days) must still draw.
    mods.hueShift = 0;
    mods.patternClockMs = 0xFFFFFFFFU;
    if (!renderProceduralPattern(name, leds, kPixels, 999U, mods)) return fail("render refused at clock wrap");
    // Other colours through the card's entry point: the engine with the same
    // stops, and not the pattern's own picture.
    {
      static const uint8_t kStops[3][3] = {{28, 7, 3}, {201, 74, 12}, {255, 216, 160}};
      CRGB recoloured[kPixels];
      mods.patternClockMs = 754321U;
      mods.bankPalette = kStops;
      mods.bankPaletteCount = 3;
      renderProceduralPattern(name, recoloured, kPixels, 999U, mods);
      bankPrepare(id, 754321U, 754321U, frame);
      for (uint16_t i = 0; i < kPixels; i++) {
        const BankRgb want = bankPixel(id, frame, float(i) / (kPixels - 1), i, kStops, 3);
        if (recoloured[i].r != want.r || recoloured[i].g != want.g || recoloured[i].b != want.b) return fail("palette ignored");
      }
      mods.bankPalette = nullptr;
      mods.bankPaletteCount = 0;
    }
    // A pattern with a layer that fades: with no elapsed time it is as at the
    // start; once every layer has faded it is dark, and stays dark for good.
    bool fades = false, allFade = true;
    for (uint8_t k = 0; k < kBankPatterns[id].layerCount; k++) {
      if (kBankPatterns[id].layers[k].fade) fades = true; else allFade = false;
    }
    if (fades) {
      CRGB start[kPixels], unknown[kPixels], late[kPixels], last[kPixels];
      mods.patternClockMs = 754321U;
      mods.patternElapsedMs = 0;
      renderProceduralPattern(name, start, kPixels, 999U, mods);
      mods.hasPatternElapsed = false;
      renderProceduralPattern(name, unknown, kPixels, 999U, mods);
      mods.hasPatternElapsed = true;
      mods.patternElapsedMs = 6U * 3600U * 1000U;
      renderProceduralPattern(name, late, kPixels, 999U, mods);
      mods.patternElapsedMs = 0xFFFFFFFFU;
      renderProceduralPattern(name, last, kPixels, 999U, mods);
      bool startLit = false, lateLit = false;
      for (uint16_t i = 0; i < kPixels; i++) {
        if (start[i] != unknown[i]) return fail("no elapsed time is not the start");
        if (late[i] != last[i]) return fail("a settled pattern changed");
        startLit = startLit || start[i].r;
        lateLit = lateLit || late[i].r || late[i].g || late[i].b;
      }
      if (!startLit) return fail("a fading pattern starts dark");
      if (allFade && lateLit) return fail("a faded pattern is not dark");
      if (!allFade && !lateLit) return fail("a settled pattern lost the layer that stays");
    }
  }
  {
    // Real time since a zone's pattern began: starts at 0, counts across the
    // millis() wrap, stops at the top, and starts again on another pattern.
    ZonePatternElapsed state;
    const uint32_t bedtime = lwPatternKey("bedtime"), hearth = lwPatternKey("hearth");
    if (bedtime == hearth) return fail("pattern keys collide");
    if (lwPatternElapsedAdvance(state, bedtime, 0xFFFFFF00U) != 0) return fail("elapsed does not start at 0");
    if (lwPatternElapsedAdvance(state, bedtime, 0x00000100U) != 0x200U) return fail("elapsed lost the millis wrap");
    for (int i = 0; i < 5; i++) lwPatternElapsedAdvance(state, bedtime, state.lastNow + 0x40000000U);
    if (lwPatternElapsedAdvance(state, bedtime, state.lastNow + 1000U) != 0xFFFFFFFFU) return fail("elapsed wrapped");
    if (lwPatternElapsedAdvance(state, hearth, state.lastNow + 1000U) != 0) return fail("a new pattern did not start at 0");
  }
  CRGB one[4];
  PatternModifiers mods;
  if (isPatternBankPattern(String("ocean")) || isPatternBankPattern(String("")) ||
      isPatternBankPattern(String("jellyfish2")) ||
      renderProceduralPattern(String("not-a-pattern"), one, 4, 0, mods)) return fail("unknown id accepted");
  if (!isSupportedProceduralPattern(String("ocean"))) return fail("a first-bank pattern was lost");
  if (bankPatternIndex(nullptr) != -1) return fail("null id");
  std::printf("%u bank patterns render through the card's entry point\n", unsigned(bankPatternCount()));
  return 0;
}

int main(int argc, char** argv) {
  if (argc < 2) return 2;
  if (!std::strcmp(argv[1], "--ids")) {
    for (uint8_t id = 0; id < bankPatternCount(); id++) std::printf("%s\n", bankPatternId(id));
    return 0;
  }
  if (!std::strcmp(argv[1], "--render")) return runRender();
  if (!std::strcmp(argv[1], "--bench")) {
    BankFrame frame;
    for (uint8_t id = 0; id < bankPatternCount(); id++) {
      const uint32_t started = micros();
      uint32_t sum = 0;
      for (uint32_t f = 0; f < 200; f++) {
        bankPrepare(id, f * 33U, f * 33U, frame);
        for (uint32_t i = 0; i < 1500; i++) sum += bankPixel(id, frame, i / 1499.0f, i).r;
      }
      std::printf("%-18s %.3f us per light (host) %u\n", bankPatternId(id), (micros() - started) / 300000.0, sum & 1U);
    }
    return 0;
  }
  if (std::strcmp(argv[1], "--cases")) return 2;
  char line[256];
  BankFrame frame;
  while (std::fgets(line, sizeof line, stdin)) {
    char name[64];
    unsigned long clockMs = 0, elapsedMs = 0;
    int count = 0;
    char colours[64] = "";  // optional: "rrggbb-rrggbb[-...]" replaces the palette
    if (std::sscanf(line, "%63s %lu %lu %d %63s", name, &clockMs, &elapsedMs, &count, colours) < 4) continue;
    uint8_t stops[6][3] = {};
    uint8_t stopCount = 0;
    for (const char* at = colours; stopCount < 6 && std::strlen(at) >= 6; at += at[6] == '-' ? 7 : 6) {
      const unsigned long rgb = std::strtoul(String(at).c_str(), nullptr, 16);
      stops[stopCount][0] = uint8_t(rgb >> 16);
      stops[stopCount][1] = uint8_t(rgb >> 8);
      stops[stopCount][2] = uint8_t(rgb);
      stopCount++;
    }
    const int16_t id = bankPatternIndex(name);
    if (id < 0) return 3;
    bankPrepare(uint8_t(id), uint32_t(clockMs), uint32_t(elapsedMs), frame);
    for (int i = 0; i < count; i++) {
      const BankRgb rgb = bankPixel(uint8_t(id), frame, count > 1 ? float(i) / float(count - 1) : 0.5f, uint32_t(i),
                                    stopCount ? stops : nullptr, stopCount);
      std::printf("%02x%02x%02x", rgb.r, rgb.g, rgb.b);
    }
    std::printf("\n");
  }
  return 0;
}
