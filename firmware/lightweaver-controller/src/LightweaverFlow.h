#pragma once

// Flows (docs/native-flow-and-recipes.md): a zone draws its pattern ONCE onto a
// short virtual line of `samples` pixels, and every light of the zone reads the
// sample its map byte names. Pure and Arduino-free so the exact functions the
// card calls are host tested (tests/native-flow.cpp).
//
// Storage: FlowConfig is three uint16 (6 bytes); the map bytes of every flow
// share one pool of LW_MAX_FLOW_POINTS bytes inside RuntimeConfig, the same
// size class as the kaleidoscope pool. A zone names its flow by one byte
// (LW_ZONE_NO_FLOW = none) kept in existing tail padding of ZoneConfig and
// ZoneSetZone, so neither struct grows.

#include <cstddef>
#include <cstdint>

constexpr uint8_t LW_MAX_FLOWS = 16;
constexpr uint16_t LW_MAX_FLOW_POINTS = 4096;
constexpr uint16_t LW_FLOW_MIN_SAMPLES = 2;
constexpr uint16_t LW_FLOW_MAX_SAMPLES = 256;
constexpr uint8_t LW_ZONE_NO_FLOW = 0xFF;
// capabilities.layerFlow / capabilities.layerRecipes
constexpr uint8_t LW_LAYER_FLOW_VERSION = 1;
constexpr uint8_t LW_LAYER_RECIPES_VERSION = 1;
// Project recipes (recipes[]): count, and the cap on their serialized size.
constexpr uint8_t LW_MAX_PROJECT_RECIPES = 16;
constexpr uint16_t LW_MAX_PROJECT_RECIPES_JSON_BYTES = 6144;
// Slots of the native recipe registry (LW_RECIPE_REGISTRY_SIZE in
// LightweaverRecipe.h, pinned equal by a test).
constexpr uint8_t LW_FLOW_RECIPE_REGISTRY_SLOTS = 32;

struct FlowConfig {
  uint16_t samples = 0;    // 2..256, 0 = this entry did not validate
  uint16_t count = 0;      // map bytes (one per light of the zone)
  uint16_t poolStart = 0;  // offset into RuntimeConfig.flowPool
};
static_assert(sizeof(FlowConfig) == 6, "flows[16] live in every RuntimeConfig copy");

enum class LwFlowError : uint8_t {
  None,
  TooMany,
  SamplesRange,
  BadBase64,
  EmptyMap,
  MapByteRange,
  PoolOverflow,
  IndexRange,
  LengthMismatch,
  Kaleidoscope,
  SourceOnly,
};

inline const char* lwFlowErrorText(LwFlowError error) {
  switch (error) {
    case LwFlowError::TooMany: return "has more flows than the card holds";
    case LwFlowError::SamplesRange: return "samples must be a whole number from 2 to 256";
    case LwFlowError::BadBase64: return "map is not valid base64";
    case LwFlowError::EmptyMap: return "map is empty";
    case LwFlowError::MapByteRange: return "map names a sample past the end of its line";
    case LwFlowError::PoolOverflow: return "maps exceed the 4096 bytes the card holds for all flows";
    case LwFlowError::IndexRange: return "names a flow that does not exist";
    case LwFlowError::LengthMismatch: return "map length does not match the zone's light count";
    case LwFlowError::Kaleidoscope: return "cannot use a flow and a kaleidoscope mapping";
    case LwFlowError::SourceOnly: return "cannot use a flow on a source-only zone";
    default: return "flow is valid";
  }
}

inline int lwBase64Value(char c) {
  if (c >= 'A' && c <= 'Z') return c - 'A';
  if (c >= 'a' && c <= 'z') return c - 'a' + 26;
  if (c >= '0' && c <= '9') return c - '0' + 52;
  if (c == '+') return 62;
  if (c == '/') return 63;
  return -1;
}

// Decoded byte count of a standard padded base64 string, or -1 when it is not
// one (length not a multiple of four, a character outside the alphabet,
// padding anywhere but the end, more than two pad characters).
inline int32_t lwBase64DecodedLength(const char* text, size_t length) {
  if (!text || length == 0 || length % 4 != 0) return -1;
  size_t pad = 0;
  if (text[length - 1] == '=') pad++;
  if (text[length - 2] == '=') pad++;
  if (pad == 0 && text[length - 3] == '=') return -1;
  for (size_t i = 0; i < length - pad; i++) {
    if (lwBase64Value(text[i]) < 0) return -1;
  }
  return static_cast<int32_t>(length / 4 * 3 - pad);
}

// Strict decode into `out` (capacity `capacity`). Trailing bits of a final
// partial group must be zero, so there is exactly one encoding per byte string.
inline bool lwBase64Decode(const char* text, size_t length, uint8_t* out,
                           size_t capacity, size_t& decoded) {
  decoded = 0;
  const int32_t expected = lwBase64DecodedLength(text, length);
  if (expected < 0 || static_cast<size_t>(expected) > capacity || !out) return false;
  size_t o = 0;
  for (size_t i = 0; i < length; i += 4) {
    const int a = lwBase64Value(text[i]);
    const int b = lwBase64Value(text[i + 1]);
    const bool padC = text[i + 2] == '=';
    const bool padD = text[i + 3] == '=';
    const int c = padC ? 0 : lwBase64Value(text[i + 2]);
    const int d = padD ? 0 : lwBase64Value(text[i + 3]);
    const uint32_t triple = (static_cast<uint32_t>(a) << 18) | (static_cast<uint32_t>(b) << 12) |
                            (static_cast<uint32_t>(c) << 6) | static_cast<uint32_t>(d);
    if (padC && (triple & 0xFFFF) != 0) return false;
    if (!padC && padD && (triple & 0xFF) != 0) return false;
    out[o++] = static_cast<uint8_t>(triple >> 16);
    if (!padC) out[o++] = static_cast<uint8_t>(triple >> 8);
    if (!padD) out[o++] = static_cast<uint8_t>(triple);
  }
  decoded = o;
  return o == static_cast<size_t>(expected);
}

// Appends one flow to flows[]/pool. On any error nothing is appended.
inline LwFlowError lwFlowAppend(FlowConfig* flows, uint8_t& flowCount, uint8_t* pool,
                                uint16_t& poolUsed, int64_t samples, const char* base64,
                                size_t base64Length) {
  if (flowCount >= LW_MAX_FLOWS) return LwFlowError::TooMany;
  if (samples < LW_FLOW_MIN_SAMPLES || samples > LW_FLOW_MAX_SAMPLES) return LwFlowError::SamplesRange;
  const int32_t length = lwBase64DecodedLength(base64, base64Length);
  if (length < 0) return LwFlowError::BadBase64;
  if (length == 0) return LwFlowError::EmptyMap;
  if (static_cast<uint32_t>(poolUsed) + static_cast<uint32_t>(length) > LW_MAX_FLOW_POINTS) {
    return LwFlowError::PoolOverflow;
  }
  size_t decoded = 0;
  if (!lwBase64Decode(base64, base64Length, pool + poolUsed, LW_MAX_FLOW_POINTS - poolUsed,
                      decoded) || decoded != static_cast<size_t>(length)) {
    return LwFlowError::BadBase64;
  }
  for (size_t i = 0; i < decoded; i++) {
    if (pool[poolUsed + i] >= samples) return LwFlowError::MapByteRange;
  }
  FlowConfig& flow = flows[flowCount++];
  flow.samples = static_cast<uint16_t>(samples);
  flow.count = static_cast<uint16_t>(decoded);
  flow.poolStart = poolUsed;
  poolUsed = static_cast<uint16_t>(poolUsed + decoded);
  return LwFlowError::None;
}

// A zone naming flow `index` must hold exactly as many lights as the map has
// bytes. `index` LW_ZONE_NO_FLOW is always valid.
inline LwFlowError lwFlowCheckZone(const FlowConfig* flows, uint8_t flowCount, uint8_t index,
                                   uint32_t zoneLights) {
  if (index == LW_ZONE_NO_FLOW) return LwFlowError::None;
  if (index >= flowCount || flows[index].samples == 0) return LwFlowError::IndexRange;
  if (flows[index].count != zoneLights) return LwFlowError::LengthMismatch;
  return LwFlowError::None;
}

// True when the zone can draw through its flow right now.
inline bool lwFlowUsable(const FlowConfig* flows, uint8_t flowCount, uint8_t index,
                         uint32_t zoneLights) {
  return index != LW_ZONE_NO_FLOW &&
         lwFlowCheckZone(flows, flowCount, index, zoneLights) == LwFlowError::None;
}

// Light i of the zone (its usable ranges in listed order, each start to end)
// takes scratch[map[i]]. Returns the lights written. `Pixel` is CRGB on the
// card; `Range` has start and count. Out-of-canvas or empty ranges are skipped
// exactly as the renderer skips them, which is also how the map was counted.
template <typename Pixel, typename Range>
inline uint32_t lwFlowSample(const Range* ranges, uint8_t rangeCount, uint32_t totalPixels,
                             const uint8_t* map, uint32_t mapCount, const Pixel* scratch,
                             uint32_t samples, Pixel* canvas) {
  uint32_t light = 0;
  for (uint8_t r = 0; r < rangeCount; r++) {
    const Range& range = ranges[r];
    if (range.count == 0 ||
        static_cast<uint32_t>(range.start) + range.count > totalPixels) continue;
    for (uint32_t offset = 0; offset < range.count; offset++, light++) {
      if (light >= mapCount) return light;
      const uint32_t sample = map[light] < samples ? map[light] : samples - 1;
      canvas[range.start + offset] = scratch[sample];
    }
  }
  return light;
}

// Recipes and recipe looks share one registry. A look with a recipe takes one
// slot (two when its preset alias differs from its id). `capacity` is what the
// registry really holds on this boot (smaller than the contract when PSRAM was
// not available).
inline bool lwRecipeRegistryFits(uint32_t lookSlots, uint32_t projectRecipes,
                                 uint32_t capacity = LW_FLOW_RECIPE_REGISTRY_SLOTS) {
  return lookSlots + projectRecipes <= capacity;
}
