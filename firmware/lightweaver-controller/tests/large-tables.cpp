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
  CHECK(LW_ZONE_SET_MAX_RANGE_PAIRS == LW_MAX_RANGES_PER_ZONE);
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
  doc["fadeMs"] = LW_PLAYLIST_RECORD_MAX_FADE_MS;  // 60000 since the Timeline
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

static bool scratchTablesComeFromTheHeapAndFailCleanly() {
  {
    LwScratch<LwArrayBlock<std::string, 4>> ok;
    CHECK(static_cast<bool>(ok));
    (*ok)[0] = "a";
    CHECK((*ok)[0] == "a");
    CHECK((*ok)[99] == (*ok)[3]);  // past the end answers the last element
  }
  lwTableSimulateScratchFailure = true;
  LwScratch<PlaylistRecord> none;
  CHECK(!none);
  // A strict client playlist refuses (false) and never touches a null record.
  JsonDocument doc;
  doc["enabled"] = false;
  doc["fadeMs"] = 100;
  doc["entries"].to<JsonArray>();
  PlaylistRecord out;
  out.enabled = true;
  out.fadeMs = 777;
  const bool accepted = decodeClientPlaylist(doc.as<JsonVariantConst>(), out,
                                             [](const char*) { return true; });
  lwTableSimulateScratchFailure = false;
  CHECK(!accepted);
  CHECK(out.enabled && out.fadeMs == 777);  // untouched on refusal
  CHECK(decodeClientPlaylist(doc.as<JsonVariantConst>(), out, [](const char*) { return true; }));
  CHECK(!out.enabled && out.fadeMs == 100);
  return true;
}

static bool playlistClearResetsEveryEntryInPlace() {
  PlaylistRecord record;
  record.enabled = true;
  record.fadeMs = 5;
  record.entryCount = 3;
  std::strcpy(record.entries[31].patternId, "stale");
  record.entries[31].dwellSeconds = 99;
  record.clear();
  CHECK(!record.enabled && record.fadeMs == LW_PLAYLIST_RECORD_DEFAULT_FADE_MS);
  CHECK(record.entryCount == 0);
  CHECK(record.entries[31].patternId[0] == '\0');
  CHECK(record.entries[31].dwellSeconds == LW_PLAYLIST_RECORD_DEFAULT_DWELL_SECONDS);
  return true;
}

static bool perSectionLooksMustBeCombo() {
  JsonDocument doc;
  deserializeJson(doc, R"([
    {"id":"a","mode":"combo","zones":[{"id":"z"}]},
    {"id":"b","mode":"pattern","zones":[{"id":"z"}]},
    {"id":"c","zones":[{"id":"z"}]},
    {"id":"d","mode":"pattern"},
    {"id":"e","mode":"pattern","zones":[]}
  ])");
  JsonArrayConst looks = doc.as<JsonArrayConst>();
  CHECK(!lwLookSetsZonesWithoutCombo(looks[0]));
  CHECK(lwLookSetsZonesWithoutCombo(looks[1]));
  CHECK(lwLookSetsZonesWithoutCombo(looks[2]));
  CHECK(!lwLookSetsZonesWithoutCombo(looks[3]));
  CHECK(!lwLookSetsZonesWithoutCombo(looks[4]));
  return true;
}

int main() {
  const bool ok = limitsAreTheDocumentedOnes() && theThirtyThirdPlaylistEntryIsDropped() &&
                  fullClientPlaylistFitsTheNvsString() && lookTuningRecordForSixtyFourLooksFits() &&
                  scratchTablesComeFromTheHeapAndFailCleanly() && playlistClearResetsEveryEntryInPlace() &&
                  perSectionLooksMustBeCombo();
  if (!ok) return 1;
  std::printf("large-tables: %d checks passed\n", checks);
  return 0;
}
