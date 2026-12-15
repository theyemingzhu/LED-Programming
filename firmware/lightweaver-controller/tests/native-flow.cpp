// Flows and project recipes, card half (docs/native-flow-and-recipes.md): the
// exact pure functions the card calls (LightweaverFlow.h).
#include <cassert>
#include <cstdint>
#include <cstdlib>
#include <cstdio>
#include <cstring>
#include <string>

#include "LightweaverFlow.h"

struct TestRange {
  uint16_t start;
  uint16_t count;
};
struct Pixel {
  int value = -1;
};

static int checks = 0;
#define CHECK(condition)                                                     \
  do {                                                                       \
    checks++;                                                                \
    if (!(condition)) {                                                      \
      std::fprintf(stderr, "FAILED line %d: %s\n", __LINE__, #condition);    \
      std::exit(1);                                                          \
    }                                                                        \
  } while (0)

static std::string encode(const uint8_t* bytes, size_t length) {
  static const char* alphabet =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  std::string out;
  for (size_t i = 0; i < length; i += 3) {
    const uint32_t a = bytes[i];
    const uint32_t b = i + 1 < length ? bytes[i + 1] : 0;
    const uint32_t c = i + 2 < length ? bytes[i + 2] : 0;
    const uint32_t triple = (a << 16) | (b << 8) | c;
    out += alphabet[(triple >> 18) & 63];
    out += alphabet[(triple >> 12) & 63];
    out += i + 1 < length ? alphabet[(triple >> 6) & 63] : '=';
    out += i + 2 < length ? alphabet[triple & 63] : '=';
  }
  return out;
}

static void base64() {
  uint8_t out[16];
  size_t n = 0;
  CHECK(lwBase64Decode("TWFu", 4, out, sizeof(out), n) && n == 3 && !memcmp(out, "Man", 3));
  CHECK(lwBase64Decode("TWE=", 4, out, sizeof(out), n) && n == 2 && !memcmp(out, "Ma", 2));
  CHECK(lwBase64Decode("TQ==", 4, out, sizeof(out), n) && n == 1 && out[0] == 'M');
  CHECK(lwBase64DecodedLength("TWFu", 4) == 3);
  CHECK(lwBase64DecodedLength("TQ==", 4) == 1);
  // not valid: bad length, bad char, padding in the middle, three pads, empty,
  // non-zero trailing bits (a second encoding of the same bytes), no capacity.
  CHECK(lwBase64DecodedLength("TWF", 3) == -1);
  CHECK(lwBase64DecodedLength("TW!u", 4) == -1);
  CHECK(lwBase64DecodedLength("T=Fu", 4) == -1);
  CHECK(lwBase64DecodedLength("T===", 4) == -1);
  CHECK(lwBase64DecodedLength("", 0) == -1);
  CHECK(!lwBase64Decode("TR==", 4, out, sizeof(out), n));
  CHECK(!lwBase64Decode("TWF=", 4, out, sizeof(out), n));
  CHECK(!lwBase64Decode("TWFu", 4, out, 2, n));
  // round trip over every length 1..40
  for (size_t length = 1; length <= 40; length++) {
    uint8_t bytes[40];
    for (size_t i = 0; i < length; i++) bytes[i] = static_cast<uint8_t>(i * 37 + length);
    const std::string text = encode(bytes, length);
    uint8_t back[64];
    CHECK(lwBase64Decode(text.c_str(), text.size(), back, sizeof(back), n));
    CHECK(n == length && !memcmp(bytes, back, length));
  }
}

struct Flows {
  FlowConfig flows[LW_MAX_FLOWS];
  uint8_t count = 0;
  uint8_t pool[LW_MAX_FLOW_POINTS] = {};
  uint16_t used = 0;
  LwFlowError add(int64_t samples, const std::string& text) {
    return lwFlowAppend(flows, count, pool, used, samples, text.c_str(), text.size());
  }
  LwFlowError addBytes(int64_t samples, const uint8_t* bytes, size_t length) {
    return add(samples, encode(bytes, length));
  }
};

static void validation() {
  Flows f;
  const uint8_t good[6] = {0, 1, 2, 3, 3, 2};
  CHECK(f.addBytes(4, good, 6) == LwFlowError::None);
  CHECK(f.count == 1 && f.flows[0].samples == 4 && f.flows[0].count == 6 && f.flows[0].poolStart == 0);
  CHECK(!memcmp(f.pool, good, 6));
  // samples out of 2..256
  CHECK(f.addBytes(1, good, 6) == LwFlowError::SamplesRange);
  CHECK(f.addBytes(257, good, 6) == LwFlowError::SamplesRange);
  CHECK(f.addBytes(-5, good, 6) == LwFlowError::SamplesRange);
  CHECK(f.addBytes(256, good, 6) == LwFlowError::None);
  // a map byte >= samples
  const uint8_t high[3] = {0, 4, 1};
  CHECK(f.addBytes(4, high, 3) == LwFlowError::MapByteRange);
  // bad base64, empty map
  CHECK(f.add(4, "not base64!") == LwFlowError::BadBase64);
  CHECK(f.add(4, "") == LwFlowError::BadBase64);
  // a failed append changes nothing
  CHECK(f.count == 2 && f.used == 12);
  CHECK(f.flows[1].poolStart == 6);

  // zone checks
  CHECK(lwFlowCheckZone(f.flows, f.count, LW_ZONE_NO_FLOW, 99) == LwFlowError::None);
  CHECK(lwFlowCheckZone(f.flows, f.count, 0, 6) == LwFlowError::None);
  CHECK(lwFlowCheckZone(f.flows, f.count, 0, 7) == LwFlowError::LengthMismatch);
  CHECK(lwFlowCheckZone(f.flows, f.count, 2, 6) == LwFlowError::IndexRange);
  CHECK(lwFlowCheckZone(f.flows, f.count, 200, 6) == LwFlowError::IndexRange);
  CHECK(lwFlowUsable(f.flows, f.count, 0, 6) && !lwFlowUsable(f.flows, f.count, 0, 5));
  CHECK(!lwFlowUsable(f.flows, f.count, LW_ZONE_NO_FLOW, 6));
  // a placeholder (samples 0) is never an existing flow
  Flows g;
  g.count = 1;
  CHECK(lwFlowCheckZone(g.flows, g.count, 0, 0) == LwFlowError::IndexRange);
  CHECK(std::strlen(lwFlowErrorText(LwFlowError::Kaleidoscope)) > 10);
  CHECK(std::strlen(lwFlowErrorText(LwFlowError::SourceOnly)) > 10);
}

static void limits() {
  Flows f;
  // pool: 4096 bytes in total across flows, then one more byte overflows
  std::string big(2048, '\0');
  for (size_t i = 0; i < big.size(); i++) big[i] = static_cast<char>(i % 200);
  CHECK(f.addBytes(256, reinterpret_cast<const uint8_t*>(big.data()), 2048) == LwFlowError::None);
  CHECK(f.addBytes(256, reinterpret_cast<const uint8_t*>(big.data()), 2048) == LwFlowError::None);
  CHECK(f.used == LW_MAX_FLOW_POINTS);
  const uint8_t one[1] = {0};
  CHECK(f.addBytes(2, one, 1) == LwFlowError::PoolOverflow);
  CHECK(f.count == 2 && f.used == LW_MAX_FLOW_POINTS);
  // 16 flows fit, a 17th is refused
  Flows h;
  for (uint8_t i = 0; i < LW_MAX_FLOWS; i++) CHECK(h.addBytes(2, one, 1) == LwFlowError::None);
  CHECK(h.addBytes(2, one, 1) == LwFlowError::TooMany);
  CHECK(h.count == LW_MAX_FLOWS && h.flows[15].poolStart == 15);
}

static void lookup() {
  // 10 lights, 4-sample flow: light i takes scratch[map[i]]
  Pixel canvas[40];
  Pixel scratch[4];
  for (int i = 0; i < 4; i++) scratch[i].value = 100 + i;
  const uint8_t map[10] = {0, 0, 0, 1, 1, 2, 2, 2, 3, 3};
  const TestRange one[1] = {{5, 10}};
  CHECK(lwFlowSample(one, 1, 40, map, 10, scratch, 4, canvas) == 10);
  for (int i = 0; i < 10; i++) CHECK(canvas[5 + i].value == 100 + map[i]);
  CHECK(canvas[4].value == -1 && canvas[15].value == -1);

  // two ranges: lights run range 0 then range 1, each start to end
  Pixel canvas2[40];
  const TestRange two[2] = {{20, 4}, {2, 6}};
  CHECK(lwFlowSample(two, 2, 40, map, 10, scratch, 4, canvas2) == 10);
  for (int i = 0; i < 4; i++) CHECK(canvas2[20 + i].value == 100 + map[i]);
  for (int i = 0; i < 6; i++) CHECK(canvas2[2 + i].value == 100 + map[4 + i]);

  // a reversed flow (map descending) reads the line backwards
  Pixel canvas3[40];
  const uint8_t rev[10] = {3, 3, 2, 2, 2, 1, 1, 0, 0, 0};
  CHECK(lwFlowSample(one, 1, 40, rev, 10, scratch, 4, canvas3) == 10);
  CHECK(canvas3[5].value == 103 && canvas3[14].value == 100);

  // an unusable range (past the canvas) is skipped, as the renderer skips it
  Pixel canvas4[40];
  const TestRange skip[3] = {{0, 3}, {38, 9}, {10, 7}};
  CHECK(lwFlowSample(skip, 3, 40, map, 10, scratch, 4, canvas4) == 10);
  for (int i = 0; i < 3; i++) CHECK(canvas4[i].value == 100 + map[i]);
  for (int i = 0; i < 7; i++) CHECK(canvas4[10 + i].value == 100 + map[3 + i]);
  CHECK(canvas4[38].value == -1);

  // a short map never reads past its end
  Pixel canvas5[40];
  CHECK(lwFlowSample(one, 1, 40, map, 4, scratch, 4, canvas5) == 4);
  CHECK(canvas5[8].value == 100 + map[3] && canvas5[9].value == -1);
}

static void recipes() {
  CHECK(LW_MAX_PROJECT_RECIPES == 16);
  // 80 slots: 64 looks plus 16 project recipes.
  CHECK(LW_FLOW_RECIPE_REGISTRY_SLOTS == 80);
  CHECK(lwRecipeRegistryFits(0, 16));
  CHECK(lwRecipeRegistryFits(64, 16));
  CHECK(!lwRecipeRegistryFits(65, 16));
  CHECK(lwRecipeRegistryFits(80, 0));
  CHECK(!lwRecipeRegistryFits(80, 1));
  CHECK(!lwRecipeRegistryFits(0, 81));
  // A card whose registry fell back to 32 slots refuses what 80 would take.
  CHECK(lwRecipeRegistryFits(16, 16, 32));
  CHECK(!lwRecipeRegistryFits(17, 16, 32));
  CHECK(!lwRecipeRegistryFits(0, 1, 0));
}

static void constants() {
  CHECK(LW_MAX_FLOWS == 16 && LW_MAX_FLOW_POINTS == 4096);
  CHECK(LW_FLOW_MIN_SAMPLES == 2 && LW_FLOW_MAX_SAMPLES == 256);
  CHECK(LW_ZONE_NO_FLOW == 0xFF);
  CHECK(LW_LAYER_FLOW_VERSION == 1 && LW_LAYER_RECIPES_VERSION == 1);
  CHECK(sizeof(FlowConfig) == 6);
}

int main() {
  base64();
  validation();
  limits();
  lookup();
  recipes();
  constants();
  std::printf("native-flow: %d checks passed\n", checks);
  return 0;
}
