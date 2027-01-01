#include <cassert>
#include <cstring>
#include <map>
#include "LightweaverTypes.h"
#include "LightweaverPsramJson.h"
#include "LightweaverMediaStorePolicy.h"
#include "LightweaverSharedClock.h"
#include "LightweaverExactWritePolicy.h"
#include "LightweaverFrameSourcePolicy.h"
#include "LightweaverLookTuning.h"
#include "LightweaverProvisioningPolicy.h"

struct Server {
  std::map<String, String> headers = {{"Origin", "studio"}, {"X-Lightweaver-Card-Id", "card"},
                                      {"X-Lightweaver-Boot-Id", "boot"},
                                      {"X-Lightweaver-Controller", "control"},
                                      {"X-Lightweaver-Controller-Generation", "5"}};
  JsonDocument reply;
  int status = 0, arguments = 0;
  String header(const char* key) { return headers.at(key); }
  int args() const { return arguments; }
  void send(int code, const char*, const String& body) {
    status = code;
    assert(!deserializeJson(reply, body));
  }
} server;
struct Repo {
  bool available() const { return true; }
  bool staged = false;
  bool stagingActive() const { return staged; }
  String current = String(64, 'b');
  const Repo& head() const { return *this; }
} repo;
RuntimeConfig runtimeConfig;
RuntimeConfig* runtimeConfigPtr = &runtimeConfig;
LookConfig* looks;
OutputConfig outputs[LW_MAX_OUTPUTS];
uint8_t currentLookIndex, activeZoneSet, outputCount, lookCount, source;
uint16_t totalPixels = 12, allocatedPixels = 512;
uint8_t pixels[553 * 3 + 1] = {}, scratch[553 * 3 + 1] = {};
uint8_t *leds = pixels, *frameBuffer = scratch;
uint32_t cardStateRevision = 41, now = 32001, lookTuningSession = 77;
bool ready = true, writable = true, blackedOut, streamLease, bootProbation, sequenceOpen;
bool sequenceFrameOwed, timelineOwned, savedBaseZonesValid, tuningInstalledLook, calibration;
bool failDraw, wrongLook, wrongZone;
float fadeScale = 1.0f;
String activePatternId = "aurora";
LookTuning liveLookTuning;
WiringSafetyStatus safety;
ZoneAnimationClock zoneAnimationClocks[LW_MAX_ZONES];
ZonePatternElapsed zonePatternElapsed[LW_MAX_ZONES];
uint32_t firstClock[2], displays;

String runtimeCardId() { return "card"; }
String runtimeBootId() { return "boot"; }
bool corsOriginAllowed(const String& s) { return s == "studio"; }
Repo& lightweaverProjectRepository() { return repo; }
uint32_t millis() { return now; }
uint32_t timelinePatternClockNow(uint32_t t) { return t; }
uint32_t runtimeStateRevision() { return cardStateRevision; }
bool controllerProofCurrent(Server& web) {
  return web.header("X-Lightweaver-Controller") == "control" &&
         web.header("X-Lightweaver-Controller-Generation") == "5";
}
bool runtimeLiveLookAvailable() { return ready && !calibration; }
bool lightweaverCardStudioMutationsEnabled() { return writable; }
bool lightweaverFirmwareBootProbationActive() { return bootProbation; }
bool lightweaverHttpFrameStreamActive() { return streamLease; }
uint8_t runtimeFrameSource() { return source; }
bool runtimeIsStreaming() { return source != LW_SRC_INTERNAL; }
bool runtimePlaylistConfigured() { return runtimeConfig.playlist.enabled; }
uint32_t currentClientPatternGeneration() { return 0; }
uint32_t currentClientPlaylistGeneration() { return 0; }
WiringSafetyStatus getRuntimeWiringSafetyStatus() { return safety; }
bool isBuiltInPatternId(const String& id) { return id == "fire" || id == "aurora"; }
bool isLoadedLookRenderable(const LookConfig& look, bool) { return isBuiltInPatternId(look.preset); }
const LookConfig* findLookByExactId(const String& id) {
  for (uint8_t i = 0; i < lookCount; ++i) if (looks[i].id == id) return &looks[i];
  return nullptr;
}
bool runtimeCanSelectPatternByIdZ(const String& zone, const String&) { return zone.empty(); }
bool runtimePatternAffectsAllOutputs(const String& zone, const String&) { return zone.empty(); }
uint8_t runtimeAffectedOutputCount(const String& zone, bool sync, ProvisioningOutputScope scope) {
  assert(zone.empty() && sync && scope == ProvisioningOutputScope::AllOutputs);
  return outputCount;
}
String runtimeAffectedOutputId(const String&, bool, ProvisioningOutputScope, uint8_t i) {
  return outputs[i].id;
}
String runtimeCurrentPatternId() { return activePatternId; }
bool runtimeIsBlackedOut() { return blackedOut; }
bool runtimeGetSyncZones() { return runtimeConfig.syncZones; }
bool runtimeHasTransientOutputCalibration() { return calibration; }
void resolveActiveZoneMirrors(const RuntimeConfig&, const LookConfig*) {}
void resolveActiveZoneReactions(const RuntimeConfig&, const LookConfig*) {}
bool startLook(uint8_t index) {
  assert(runtimeConfig.syncZones && !streamLease && !blackedOut);
  ++lookTuningSession;
  activePatternId = wrongLook ? "wrong" : looks[index].id;
  for (uint8_t i = 0; i < runtimeConfig.zoneCount; ++i) {
    runtimeConfig.zones[i].patternId = wrongZone && i ? "other" : looks[index].preset;
    firstClock[i] = lwZoneClockAdvance(zoneAnimationClocks[i], now, 1.0f);
    zonePatternElapsed[i].started = true;
    pixels[i] = 9;
  }
  return !failDraw;
}
void showLeds() { ++displays; }
uint32_t dayHolds;
void lightweaverDayHold() {
  assert(displays == dayHolds + 1);
  ++dayHolds;
}
#include "look-with-clock.inc"

static JsonDocument command(uint32_t clock = 123) {
  JsonDocument doc;
  doc["patternId"] = "hearth";
  doc["clockMs"] = clock;
  doc["syncZones"] = true;
  doc["expectedHead"] = String(64, 'b');
  doc["projectFingerprint"] = String(64, 'a');
  return doc;
}
static void reject(JsonDocument doc = command()) {
  server.status = 0;
  handleLookWithClockControl(doc);
  assert(server.status >= 400 && server.reply["ok"] == false);
  assert(cardStateRevision == 41 && displays == 0 && lookTuningSession == 77);
  assert(dayHolds == 0);
  assert(!runtimeConfig.syncZones && !currentLookIndex && activePatternId == "aurora");
  for (uint8_t i = 0; i < 2; ++i) {
    assert(!zoneAnimationClocks[i].pendingSet && zoneAnimationClocks[i].virtualMs == 77);
    assert(!zonePatternElapsed[i].started && runtimeConfig.zones[i].patternId == "aurora");
    assert(!pixels[i]);
  }
}
int main() {
  assert(lwEnsureConfigTables(runtimeConfig));
  looks = runtimeConfig.looks.data();
  runtimeConfig.lookCount = lookCount = 3;
  runtimeConfig.zoneCount = runtimeConfig.outputCount = outputCount = 2;
  runtimeConfig.projectFingerprint = String(64, 'a');
  runtimeConfig.knownGoodProject = safety.hasKnownGood = true;
  runtimeConfig.syncZones = false;
  for (uint8_t i = 0; i < 2; ++i) {
    outputs[i].id = i ? "right" : "left";
    outputs[i].enabled = true;
    outputs[i].pixels = 6;
    runtimeConfig.outputs[i] = outputs[i];
    runtimeConfig.zones[i].rangeCount = 1;
    looks[i].id = i ? "hearth" : "aurora";
    looks[i].mode = "procedural";
    looks[i].preset = i ? "fire" : "aurora";
    zoneAnimationClocks[i].virtualMs = 77;
  }
  looks[2].id = "combo";
  looks[2].mode = "combo";
  looks[2].hasZoneLooks = true;
  JsonDocument ids;
  auto canvas = [](uint16_t active, uint16_t capacity) {
    totalPixels = active;
    allocatedPixels = capacity;
    for (uint8_t i = 0; i < 2; ++i) {
      outputs[i].pixels = i ? active - active / 2 : active / 2;
      outputs[i].start = i ? active / 2 : 0;
      runtimeConfig.outputs[i] = outputs[i];
    }
  };
  for (auto active : {0U, 513U}) {
    canvas(active, 512);
    runtimeWriteLookWithClockIds(ids.to<JsonArray>());
    assert(!ids.size());
    reject();
  }
  canvas(12, 512);
  // A clamped or stale active count must never stand in for the installed wiring.
  --totalPixels;
  reject();
  ++totalPixels;
  runtimeWriteLookWithClockIds(ids.to<JsonArray>());
  assert(ids.size() == 2 && ids[0] == "aurora" && ids[1] == "hearth");
  // Pre-capability behavior: the standalone clock rejects a mixed command.
  auto mixed = command();
  handleSharedClockControl(mixed);
  assert(server.status == 400 && !zoneAnimationClocks[0].pendingSet && !displays);
  for (auto& entry : server.headers) {
    const String original = entry.second;
    entry.second = "other"; reject();
    entry.second = ""; reject();
    entry.second = original;
  }
  for (auto key : {"patternId", "syncZones", "clockMs", "expectedHead", "projectFingerprint"}) {
    auto doc = command();
    doc.remove(key); reject(doc);
    doc[key] = nullptr; reject(doc);
  }
  for (const char* id : {"", "fire", "combo", "aurora ", "uninstalled"}) {
    auto doc = command(); doc["patternId"] = id; reject(doc);
  }
  for (const char* key : {"zone", "cancelStream", "brightness", "on", "expectedCardId", "playlist"}) {
    auto doc = command(); doc[key] = true; reject(doc);
  }
  for (const char* key : {"expectedHead", "projectFingerprint"}) {
    auto doc = command(); doc[key] = String(64, 'f'); reject(doc);
    doc[key] = 12; reject(doc);
  }
  auto bad = command();
  bad["syncZones"] = false; reject(bad);
  bad["syncZones"] = 1; reject(bad);
  bad = command(); bad["clockMs"] = -1; reject(bad);
  bad["clockMs"] = 3.5; reject(bad);
  bad["clockMs"] = "20"; reject(bad);
  bad["clockMs"] = 4294967296ULL; reject(bad);
  bad["clockMs"] = true; reject(bad);
  bad = command(); bad["patternId"] = String("hearth\0other", 12); reject(bad);
  server.arguments = 1; reject(); server.arguments = 0;
  ready = false; reject(); ready = true;
  writable = false; reject(); writable = true;
  for (auto blocked : {&repo.staged, &blackedOut, &streamLease, &bootProbation, &sequenceOpen,
       &sequenceFrameOwed, &timelineOwned, &savedBaseZonesValid, &calibration, &safety.hasCandidate,
       &runtimeConfig.provisionalProject, &runtimeConfig.playlist.enabled, &runtimeConfig.zones[0].blackout,
       &looks[1].hasNativeRecipe, &looks[1].hasZoneLooks, &lwTableSimulateLowInternalHeap}) {
    *blocked = true;
    runtimeWriteLookWithClockIds(ids.to<JsonArray>());
    assert(ids.size() == 0 || (ids.size() == 1 && ids[0] == "aurora"));
    reject();
    *blocked = false;
  }
  for (uint8_t next : {LW_SRC_HTTP_PHYSICAL, LW_SRC_ARTNET, LW_SRC_WLED_REALTIME, LW_SRC_STUDIO_PHYSICAL}) {
    source = next; reject(); source = LW_SRC_INTERNAL;
  }
  outputs[1].id = runtimeConfig.outputs[1].id = "left"; reject();
  outputs[1].id = runtimeConfig.outputs[1].id = "right";
  looks[2].id = "hearth"; reject(); looks[2].id = "combo";
  looks[1].mode = "sequence"; reject(); looks[1].mode = "procedural";
  looks[1].zoneSet = 1; reject(); looks[1].zoneSet = 0;
  // A failed first draw, inconsistent selection or allocation cannot leave
  // the old look on a new clock, or emit even one frame.
  for (auto fault : {&lwTableSimulateScratchFailure, &wrongLook, &wrongZone, &failDraw}) {
    *fault = true; reject(); *fault = false;
  }
  for (uint16_t active : {12, 300, 512, 553}) {
    canvas(active, active == 553 ? 553 : 512);
    runtimeWriteLookWithClockIds(ids.to<JsonArray>());
    assert(ids.size() == 2 && ids[1] == "hearth");
    const uint32_t clock = active == 12 ? 0U : active == 553 ? UINT32_MAX : 12345U;
    scratch[3 * active] = 0xA5;
    const auto previous = displays;
    auto doc = command(clock);
    handleLookWithClockControl(doc);
    const auto& out = server.reply;
    assert(server.status == 200 && out["ok"] == true && displays == previous + 1);
    assert(dayHolds == displays);
    assert(scratch[3 * active] == 0xA5);
    assert(firstClock[0] == clock && firstClock[1] == clock);
    for (auto& slot : zoneAnimationClocks) assert(!slot.pendingSet);
    assert(out["clockMs"] == clock && out["appliedAtUptimeMs"] == now);
    assert(out["cardId"] == "card" && out["bootId"] == "boot");
    assert(out["projectHead"] == repo.current && out["projectFingerprint"] == runtimeConfig.projectFingerprint);
    assert(out["patternId"] == "hearth" && out["appliedPatternId"] == "hearth");
    assert(out["confirmedLook"]["zone"] == "" && out["confirmedLook"]["patternId"] == "hearth");
    assert(out["confirmedLook"]["syncZones"] == true && out["blackout"] == false);
    assert(out["outputCalibrationActive"] == false && out["affectedOutputCount"] == 2);
    assert(out["affectedOutputScope"] == "all-active-outputs" && out["affectedOutputs"].size() == 2);
    assert(out["affectedOutputs"][0] == "left" && out["affectedOutputs"][1] == "right");
    assert(out["stateRevision"] == 41 + displays && cardStateRevision == 41 + displays);
    assert(runtimeConfig.zones[0].patternId == "fire" && runtimeConfig.zones[1].patternId == "fire");
    ++now;
  }
  // A ring on one output still gets the whole-piece receipt.
  canvas(12, 512);
  outputCount = runtimeConfig.outputCount = runtimeConfig.zoneCount = 1;
  outputs[0].pixels = runtimeConfig.outputs[0].pixels = 12;
  auto ring = command();
  handleLookWithClockControl(ring);
  assert(server.status == 200 && server.reply["affectedOutputCount"] == 1);
  assert(server.reply["affectedOutputs"].size() == 1 && server.reply["affectedOutputs"][0] == "left");
  assert(firstClock[0] == 123 && dayHolds == displays);
  // Clock maintenance alone must not suspend the automatic day schedule.
  JsonDocument clockOnly;
  clockOnly["clockMs"] = 50U;
  const auto previousHolds = dayHolds;
  handleSharedClockControl(clockOnly);
  assert(server.status == 200 && dayHolds == previousHolds);
}
