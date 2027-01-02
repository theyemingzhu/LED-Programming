#pragma once

#include <ArduinoJson.h>
#include <cstdint>
#include <cstring>

namespace lightweaver {

constexpr uint8_t kLiveLookSaveVersion = 1;

enum class LiveLookResult : uint8_t {
  Saved, NormalInstall, Conflict, Invalid, StorageFailed, ActivationFailed, RecoveryRequired
};

// Parse the full operation generation, including values above signed LONG_MAX.
// Never accept a partial number as the authority for a different generation.
inline uint32_t liveLookGeneration(const char* text) {
  if (!text || !*text || *text == '0') return 0;
  uint32_t n = 0;
  while (*text) {
    if (*text < '0' || *text > '9') return 0;
    const uint32_t digit = *text++ - '0';
    if (n > (UINT32_MAX - digit) / 10) return 0;
    n = n * 10 + digit;
  }
  return n;
}

// Discard ONLY fields swapped by runtimeActivateLiveLook. Everything left,
// including new fields added in future, must match the saved installation.
// Compare against the actual persisted bytes, never transient playback state.
inline bool stripLiveAppearance(JsonObject doc) {
  if (!doc["looks"].is<JsonArrayConst>() || !doc["looks"].size() ||
      !doc["zones"].is<JsonArrayConst>() || !doc["zones"].size() ||
      !doc["startupPatternId"].is<const char*>() || !doc["piece"]["id"].is<const char*>() ||
      !doc["projectRevision"].is<uint32_t>() || !doc["projectFingerprint"].is<const char*>())
    return false;
  for (const char* key : {"patterns", "timeline", "playlist", "zoneSets", "shapeMap",
                          "recipes", "productionJobId", "productionJobDigest", "provisional"})
    if (!doc[key].isUnbound()) return false;
  for (JsonObjectConst look : doc["looks"].as<JsonArrayConst>()) {
    if (!look["id"].is<const char*>() || !look["nativeRecipe"].isUnbound() ||
        !look["recipe"].isUnbound() || !look["zoneSet"].isUnbound()) return false;
    const char* mode = look["mode"] | "procedural";
    if (strcmp(mode, "procedural") && strcmp(mode, "preset") && strcmp(mode, "combo"))
      return false;
  }
  for (JsonObject zone : doc["zones"].as<JsonArray>()) {
    if (!zone["id"].is<const char*>() || !zone["ranges"].is<JsonArrayConst>()) return false;
    for (const char* key : {"patternId", "brightness", "speed", "hueShift", "customHue",
                            "customSaturation", "customBreathe", "breatheLowerPct",
                            "breatheUpperPct", "breatheCycleSeconds", "customDrift",
                            "driftHueMin", "driftHueMax", "blackout"})
      zone.remove(key);
  }
  for (const char* key : {"looks", "startupPatternId", "syncZones", "projectRevision",
                          "projectFingerprint"})
    doc.remove(key);
  return true;
}

inline bool sameLiveLookInstallation(JsonDocument& previous, JsonDocument& next) {
  if (previous.overflowed() || next.overflowed() ||
      previous["projectFingerprint"] == next["projectFingerprint"]) return false;
  return stripLiveAppearance(previous.as<JsonObject>()) &&
         stripLiveAppearance(next.as<JsonObject>()) &&
         previous.as<JsonObjectConst>() == next.as<JsonObjectConst>();
}

// Only the inactive file is written. One byte chooses the canonical slot
// after the exact readback and a second check of authority. A select failure
// can be a lost acknowledgement, so restore and verify the previous slot even
// then. The activation callback restores RAM on failure and never darkens the
// strip. No failed transaction may fall through to a second, rebooting save.
template <class Authorized, class Stage, class Select, class Activate>
LiveLookResult commitLiveLook(Authorized authorized, Stage stage, Select select, Activate activate) {
  if (!authorized()) return LiveLookResult::Conflict;
  if (!stage()) return LiveLookResult::StorageFailed;
  if (!authorized()) return LiveLookResult::Conflict;
  const bool selected = select(true);
  const bool valid = selected && authorized();
  if (valid && activate()) return LiveLookResult::Saved;
  if (!select(false)) return LiveLookResult::RecoveryRequired;
  if (selected && !valid) return LiveLookResult::Conflict;
  return selected ? LiveLookResult::ActivationFailed : LiveLookResult::StorageFailed;
}

}  // namespace lightweaver
