#include "LightweaverWallPicture.h"

#include <Arduino.h>
#include <ArduinoJson.h>
#include <Preferences.h>

#include "LightweaverRuntimeApi.h"

// Where this piece hangs, kept in the card's own namespace so a factory reset
// takes it along. Read once, on first use.
namespace {
constexpr const char* kNamespace = "lightweaver";
constexpr const char* kKey = "wall";
lightweaver::WallPlace g_place;
bool g_loaded = false;
}  // namespace

const lightweaver::WallPlace& runtimeWallPlace() {
  if (!g_loaded) {
    g_loaded = true;
    Preferences prefs;
    if (prefs.begin(kNamespace, true)) {
      uint8_t blob[lightweaver::kWallBlobBytes] = {};
      if (prefs.isKey(kKey) && prefs.getBytesLength(kKey) == sizeof(blob)) {
        g_place = lightweaver::wallPlaceRead(blob, prefs.getBytes(kKey, blob, sizeof(blob)));
      }
      prefs.end();
    }
  }
  return g_place;
}

bool runtimeSetWallPlace(const lightweaver::WallPlace& place) {
  if (lightweaver::wallPlaceSame(place, runtimeWallPlace())) return true;
  Preferences prefs;
  if (!prefs.begin(kNamespace, false)) return false;
  bool kept;
  if (place.set) {
    uint8_t blob[lightweaver::kWallBlobBytes];
    lightweaver::wallPlaceWrite(place, blob);
    kept = prefs.putBytes(kKey, blob, sizeof(blob)) == sizeof(blob);
  } else {
    kept = !prefs.isKey(kKey) || prefs.remove(kKey);
  }
  prefs.end();
  if (kept) g_place = place;
  return kept;
}

// { x, y, s, w, h }, or null when the piece is not on a wall.
void runtimeWriteWallPlace(JsonVariant target) {
  const lightweaver::WallPlace& place = runtimeWallPlace();
  if (!place.set) {
    target.set(nullptr);
    return;
  }
  JsonObject wall = target.to<JsonObject>();
  wall["x"] = place.x;
  wall["y"] = place.y;
  wall["s"] = place.s;
  wall["w"] = place.w;
  wall["h"] = place.h;
}
