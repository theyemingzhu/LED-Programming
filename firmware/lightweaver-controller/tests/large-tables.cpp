// Host test for the firmware 1.5.0 table limits: the numbers themselves, the
// 33rd playlist entry being dropped, and the 32-entry client playlist record
// fitting the NVS string with the longest ids.
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <string>

#include <ArduinoJson.h>

#include "LightweaverStorage.h"
#include "LightweaverTypes.h"

static int checks = 0;
#define CHECK(condition)                                                          \
  do {                                                                            \
    if (!(condition)) {                                                           \
      std::fprintf(stderr, "FAILED %s:%d  %s\n", __FILE__, __LINE__, #condition); \
      return false;                                                               \
    }                                                                             \
    checks++;                                                                     \
  } while (0)

static bool limitsAreTheDocumentedOnes() {
  CHECK(LW_MAX_ZONES == 32);
  CHECK(LW_MAX_LOOKS == 64);
  CHECK(LW_MAX_RANGES_PER_ZONE == 12);
  CHECK(LW_MAX_ZONE_SETS == 8);
  CHECK(LW_MAX_PLAYLIST_ENTRIES == 32);
  CHECK(LW_PLAYLIST_RECORD_MAX_ENTRIES == LW_MAX_PLAYLIST_ENTRIES);
  CHECK(lightweaver::LW_RECIPE_REGISTRY_SIZE == 80);
  CHECK(LW_LARGE_TABLES_VERSION == 1);
  // Live-look resume is the one record that cannot grow with the zone limit.
  CHECK(LW_LIVE_LOOK_MAX_ZONES == 12);
  CHECK(LW_CARD_HARDWARE_MAX_LOOKS == LW_MAX_LOOKS);
  CHECK(LW_CARD_HARDWARE_MAX_ZONE_SETS == LW_MAX_ZONE_SETS);
  return true;
}

static uint16_t g_dropped = 0;
static void recordDropped(uint16_t count) { g_dropped = count; }

static bool theThirtyThirdPlaylistEntryIsDropped() {
  JsonDocument doc;
  JsonArray entries = doc["entries"].to<JsonArray>();
  for (int i = 0; i < 33; i++) {
    JsonObject entry = entries.add<JsonObject>();
    char id[16];
    std::snprintf(id, sizeof(id), "look-%d", i);
    entry["patternId"] = id;
    entry["dwellSeconds"] = 30;
  }
  PlaylistRecord record;
  g_dropped = 0;
  CHECK(decodePlaylistRecord(doc.as<JsonVariant>(), record, recordDropped));
  CHECK(record.entryCount == 32);
  CHECK(g_dropped == 1);
  CHECK(std::strcmp(record.entries[31].patternId, "look-31") == 0);
  return true;
}

static bool fullClientPlaylistFitsTheNvsString() {
  // The shape encodeClientPlaylist (LightweaverStorage.cpp) writes, with the
  // longest ids the record keeps (39 characters) and the longest dwell.
  JsonDocument doc;
  doc["enabled"] = true;
  doc["fadeMs"] = 10000;
  JsonArray entries = doc["entries"].to<JsonArray>();
  const std::string id(LW_PLAYLIST_PATTERN_ID_BYTES - 1, 'x');
  for (int i = 0; i < LW_MAX_PLAYLIST_ENTRIES; i++) {
    JsonObject entry = entries.add<JsonObject>();
    entry["patternId"] = id;
    entry["dwellSeconds"] = 3600;
  }
  const size_t bytes = measureJson(doc);
  std::printf("32-entry client playlist, worst case: %zu bytes (NVS string limit 3968)\n", bytes);
  CHECK(bytes < 3968);
  return true;
}

static bool lookTuningRecordForSixtyFourLooksFits() {
  // [index, revision, brightness, speed, hue] per look, worst-case numbers.
  JsonDocument doc;
  doc["configDigest"] = std::string(64, 'a');
  doc["installId"] = std::string(17, 'b');
  JsonArray entries = doc["entries"].to<JsonArray>();
  for (int i = 0; i < LW_MAX_LOOKS; i++) {
    JsonArray row = entries.add<JsonArray>();
    row.add(i);
    row.add(4294967295U);
    row.add(0.123456f);
    row.add(2.345678f);
    row.add(-128);
  }
  const size_t bytes = measureJson(doc);
  std::printf("64-look tuning record, worst case: %zu bytes (NVS string limit 3968)\n", bytes);
  CHECK(bytes < 3968);
  return true;
}

int main() {
  const bool ok = limitsAreTheDocumentedOnes() && theThirtyThirdPlaylistEntryIsDropped() &&
                  fullClientPlaylistFitsTheNvsString() && lookTuningRecordForSixtyFourLooksFits();
  if (!ok) return 1;
  std::printf("large-tables: %d checks passed\n", checks);
  return 0;
}
