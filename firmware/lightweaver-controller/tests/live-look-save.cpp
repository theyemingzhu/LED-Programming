#include <cassert>
#include <fstream>
#include <map>
#include <string>
#include "LightweaverLiveLookSave.h"
#include "LightweaverOwnerCapability.h"
#include "LightweaverFrameSourcePolicy.h"
#include "LightweaverHttpFrameStream.h"
#include "LightweaverTypes.h"
#include "LightweaverLookTuning.h"

using namespace lightweaver;

namespace {
struct Server {
  std::map<String, String> headers;
  String header(const char* key) const { return headers.at(key); }
  String hostHeader() const { return "station.local"; }
} server;
bool controllerProofCurrent(Server& web) {
  return web.header("X-Lightweaver-Controller") == "control" &&
         web.header("X-Lightweaver-Controller-Generation") == "5";
}
struct Project {
  bool staged = false;
  bool available() const { return true; }
  bool stagingActive() const { return staged; }
  String currentHead() const { return "head"; }
} repo;
struct Installed { String projectFingerprint = "before"; } installed;
static Installed* runtimeConfigPtr = &installed;
static uint32_t now = 100;
static uint32_t millis() { return now; }
static bool ready = true;
static bool runtimeLiveLookAvailable() { return ready; }
static bool lightweaverFirmwareBootProbationActive() { return false; }
static bool lightweaverCardStudioMutationsEnabled() { return true; }
static Project& lightweaverProjectRepository() { return repo; }
static String runtimeNetworkIdentity() { return "network"; }
static String runtimeCardId() { return "card"; }
static String runtimeBootId() { return "boot"; }
static bool g_streamLeaseActive = false;
static uint32_t g_streamExpiresAtMs = 1000;
static LightweaverHttpStreamBinding g_streamBinding;
static uint8_t source = LW_SRC_INTERNAL;
static uint8_t runtimeFrameSource() { return source; }
static bool runtimeIsStreaming() { return source != LW_SRC_INTERNAL; }
}
bool lightweaverHttpFrameStreamActive() { return g_streamLeaseActive; }
#include "live-look-authority.inc"

static void checkAuthority() {
  const LightweaverOwnerBinding binding{"card", "boot", "origin", "station.local",
                                        "network", "session", 2, "head"};
  server.headers = {{"X-Lightweaver-Card-Id", "card"}, {"X-Lightweaver-Boot-Id", "boot"},
    {"Origin", "origin"}, {"X-Lightweaver-Owner-Session", "session"},
    {"X-Lightweaver-Operation-Generation", "2"}, {"X-Lightweaver-Expected-Head", "head"},
    {"X-Lightweaver-Live-Look", "before"}, {"X-Lightweaver-Capability", "grant"},
    {"X-Lightweaver-Controller", "control"}, {"X-Lightweaver-Controller-Generation", "5"}};
  for (auto& entry : server.headers) {
    assert(lightweaverOwnerCapability().issue(binding, "grant", now));
    assert(liveLookAuthorized());
    const String expected = entry.second;
    entry.second = "other";
    assert(!liveLookAuthorized());
    entry.second = expected;
  }
  assert(lightweaverOwnerCapability().issue(binding, "grant", now));
  installed.projectFingerprint = "after";
  assert(!liveLookAuthorized());  // dropped receipt, request sent again
  installed.projectFingerprint = "before";
  ready = false; assert(!liveLookAuthorized()); ready = true;
  repo.staged = true; assert(!liveLookAuthorized()); repo.staged = false;
  source = LW_SRC_HTTP; assert(!liveLookAuthorized());
  g_streamLeaseActive = true;
  g_streamBinding = {"card", "boot", "session", 2, "station.local", "origin", "network"};
  assert(liveLookAuthorized());
  for (uint8_t other : {LW_SRC_ARTNET, LW_SRC_WLED_REALTIME, LW_SRC_STUDIO_PHYSICAL}) {
    source = other;
    assert(!liveLookAuthorized());
  }
  source = LW_SRC_HTTP_PHYSICAL; assert(liveLookAuthorized());
  g_streamBinding.ownerSessionId = "another"; assert(!liveLookAuthorized());
  g_streamBinding.ownerSessionId = "session";
  g_streamBinding.operationGeneration = 1; assert(!liveLookAuthorized());
  g_streamBinding.operationGeneration = 2;
  now = 1001; assert(!liveLookAuthorized());
  g_streamLeaseActive = false;
  source = LW_SRC_INTERNAL; assert(liveLookAuthorized());
  now = 61000; assert(!liveLookAuthorized());
}

// Actual look table, startup selection, live exchange and rollback. Model
// only the draw boundary here. look-during-studio-stream.mjs separately
// executes the real startLook against a held canvas.
namespace drawing {
RuntimeConfig runtimeConfig;
LookConfig* looks;
uint8_t lookCount, currentLookIndex, activeZoneSet, outputCount;
String startupLookId, activePatternId, ledType, ledColorOrder;
uint16_t totalPixels, allocatedPixels;
uint32_t ledMaxMilliamps, lookTuningSession;
float brightnessLimit, runtimeLookBrightness[LW_MAX_LOOKS];
bool sequenceOpen, sequenceFrameOwed, timelineOwned, savedBaseZonesValid;
bool leds = true, failDraw, tuningInstalledLook;
LookTuning liveLookTuning;
bool runtimePlaylistConfigured() { return runtimeConfig.playlist.enabled; }
uint32_t currentClientPatternGeneration() { return 0; }
uint32_t currentClientPlaylistGeneration() { return 0; }
bool isSupportedProceduralPattern(const String& id) { return isSupportedLegacyProceduralPattern(id); }
bool isSupportedPresetPattern(const String&) { return false; }
bool isBuiltInPatternId(const String& id) { return isSupportedProceduralPattern(id); }
bool isSupportedCompiledPattern(const String& id) { return isBuiltInPatternId(id); }
bool lwProjectRecipeDeclared(const RuntimeConfig&, const String&) { return false; }
void resolveActiveZoneMirrors(const RuntimeConfig&, const LookConfig*) {}
void resolveActiveZoneReactions(const RuntimeConfig&, const LookConfig*) {}
bool startLook(uint8_t index) {
  activePatternId = looks[index].id;
  ++lookTuningSession;
  runtimeConfig.zones[0].patternId = looks[index].preset;
  return !failDraw;
}
#include "live-look-activation.inc"

// Only the plain built-in look fields used by these fixtures. Strict
// validation is still mandatory on the production path before this point.
static RuntimeConfig model(JsonDocument& doc) {
  RuntimeConfig c;
  assert(lwEnsureConfigTables(c));
  c.startupLookId = doc["startupPatternId"] | "";
  c.projectRevision = doc["projectRevision"] | 0U;
  c.projectFingerprint = doc["projectFingerprint"] | "";
  c.configDigest = "digest-" + c.projectFingerprint;
  c.maxMilliamps = doc["led"]["maxMilliamps"] | 1500U;
  c.brightnessLimit = doc["led"]["brightnessLimit"] | 0.65f;
  for (JsonObjectConst out : doc["led"]["outputs"].as<JsonArrayConst>()) {
    assert(c.outputCount < LW_MAX_OUTPUTS);
    c.outputs[c.outputCount++].pixels = out["pixels"] | 0;
  }
  c.zoneCount = doc["zones"].size();
  c.lookCount = 1;
  const JsonObjectConst look = doc["looks"][0].as<JsonObjectConst>();
  c.looks[0].id = look["id"] | "";
  c.looks[0].mode = look["mode"] | "procedural";
  c.looks[0].preset = look["preset"] | c.looks[0].id.c_str();
  c.zones[0].patternId = c.looks[0].preset;
  return c;
}

void checkActivation(JsonDocument& oldDoc, JsonDocument& newDoc,
                     uint16_t capacity = 0, bool eligible = true) {
  runtimeConfig = model(oldDoc);
  RuntimeConfig next = model(newDoc);
  looks = runtimeConfig.looks.data();
  lookCount = runtimeConfig.lookCount;
  activePatternId = startupLookId = runtimeConfig.startupLookId;
  totalPixels = configTotalPixels(runtimeConfig);
  // The boot allocator reserves at least 512 pixels, including on a ring.
  allocatedPixels = capacity ? capacity : totalPixels < 512 ? 512 : totalPixels;
  outputCount = runtimeConfig.outputCount;
  ledType = runtimeConfig.ledType;
  ledColorOrder = runtimeConfig.ledColorOrder;
  brightnessLimit = runtimeConfig.brightnessLimit;
  ledMaxMilliamps = runtimeConfig.maxMilliamps;
  const auto oldTable = looks;
  const auto newTable = next.looks.data();
  const String oldId = activePatternId, oldPattern = runtimeConfig.zones[0].patternId;
  const String newId = next.startupLookId, newDigest = next.configDigest;
  const auto oldSession = lookTuningSession;
  if (!eligible) {
    assert(!runtimeCanActivateLiveLook(next) && !runtimeActivateLiveLook(next));
    assert(looks == oldTable && activePatternId == oldId && lookTuningSession == oldSession);
    return;
  }
  assert(runtimeCanActivateLiveLook(next));
  ++runtimeConfig.outputs[0].pixels;
  assert(!runtimeCanActivateLiveLook(next));
  --runtimeConfig.outputs[0].pixels;
  ++next.outputs[0].pixels; assert(!runtimeCanActivateLiveLook(next)); --next.outputs[0].pixels;
  ++next.maxMilliamps; assert(!runtimeCanActivateLiveLook(next)); --next.maxMilliamps;
  next.playlist.enabled = true; assert(!runtimeCanActivateLiveLook(next)); next.playlist.enabled = false;
  lwTableSimulateLowInternalHeap = true;
  assert(!runtimeActivateLiveLook(next));
  lwTableSimulateLowInternalHeap = false;
  failDraw = true;
  assert(!runtimeActivateLiveLook(next));
  assert(activePatternId == oldId && lookTuningSession == oldSession);
  assert(oldTable == looks && oldTable == runtimeConfig.looks.data());
  assert(runtimeConfig.zones[0].patternId == oldPattern && next.looks.data() == newTable);
  failDraw = false;
  assert(runtimeActivateLiveLook(next));
  assert(activePatternId == newId && runtimeConfig.configDigest == newDigest);
  assert(looks == newTable && next.looks.data() == oldTable && looks[0].id == newId);
  assert(runtimeConfig.zones[0].patternId == looks[0].preset);
}
}

// Optional compact packages are supplied by a separate Studio serializer
// test. Neither the files nor their contents are included in the test log.
static void checkPair(const char* oldPath, const char* newPath) {
  std::ifstream oldFile(oldPath), newFile(newPath);
  JsonDocument oldDoc, next;
  assert(!deserializeJson(oldDoc, oldFile) && !deserializeJson(next, newFile));
  const JsonObjectConst look = next["looks"][0].as<JsonObjectConst>();
  assert(look["id"] == next["startupPatternId"]);
  assert(isSupportedLegacyProceduralPattern(look["preset"] | look["id"] | ""));
  JsonDocument changed = next;
  changed["led"]["maxMilliamps"] = 99999;
  JsonDocument unchanged = oldDoc;
  assert(!sameLiveLookInstallation(unchanged, changed));
  drawing::checkActivation(oldDoc, next);
  assert(sameLiveLookInstallation(oldDoc, next));
}

// A compacted Studio package. Changes to the look table, startup id and
// section appearance must never implicitly allow a new pin or a new section.
static const char* previous = R"({
  "piece":{"id":"tree","name":"Tree"},
  "projectRevision":3,"projectFingerprint":"1234567890abcdef",
  "controls":{"next":8},
  "led":{"outputs":[{"id":"one","pin":16,"pixels":12}],"brightnessLimit":0.45,
         "maxMilliamps":5000,"colorOrder":"RGB","calibration":{"red":0.9}},
  "zones":[{"id":"ring","ranges":[{"start":0,"count":12}],"patternId":"aurora"}],
  "looks":[{"id":"aurora"}],"startupPatternId":"aurora"
})";

template <class Edit>
static bool compatible(Edit edit) {
  JsonDocument oldDoc, next;
  assert(!deserializeJson(oldDoc, previous));
  assert(!deserializeJson(next, previous));
  next["projectRevision"] = 4;
  next["projectFingerprint"] = "0123456789abcdef";
  next["looks"][0]["id"] = "ocean";
  next["startupPatternId"] = "ocean";
  next["zones"][0]["patternId"] = "ocean";
  next["zones"][0]["speed"] = 0.75;
  edit(next);
  return sameLiveLookInstallation(oldDoc, next);
}

static void checkIdentity() {
  assert(compatible([](JsonDocument& next) {
    JsonDocument oldDoc;
    assert(!deserializeJson(oldDoc, previous));
    for (unsigned active : {12U, 300U, 512U, 553U, 513U, 0U}) {
      JsonDocument before = oldDoc, after = next;
      for (auto* doc : {&before, &after}) {
        (*doc)["led"]["outputs"][0]["pixels"] = active;
        (*doc)["zones"][0]["ranges"][0]["count"] = active;
      }
      drawing::checkActivation(before, after, active == 553 ? 553 : 512, active != 513 && active != 0);
    }
  }));
  assert(compatible([](JsonDocument&) {}));
  assert(compatible([](JsonDocument& d) {
    d["looks"][0]["mode"] = "combo";
    d["looks"][0]["zones"][0]["id"] = "ring";
    d["looks"][0]["zones"][0]["patternId"] = "fire";
    d["syncZones"] = false;
  }));
  assert(!compatible([](JsonDocument& d) { d["piece"]["id"] = "different"; }));
  assert(!compatible([](JsonDocument& d) { d["controls"]["next"] = 7; }));
  assert(!compatible([](JsonDocument& d) { d["led"]["maxMilliamps"] = 6000; }));
  assert(!compatible([](JsonDocument& d) { d["led"]["brightnessLimit"] = 0.5; }));
  assert(!compatible([](JsonDocument& d) { d["led"]["colorOrder"] = "GRB"; }));
  assert(!compatible([](JsonDocument& d) { d["led"]["calibration"]["red"] = 1; }));
  assert(!compatible([](JsonDocument& d) { d["led"]["outputs"][0]["pin"] = 17; }));
  assert(!compatible([](JsonDocument& d) { d["led"]["outputs"][0]["pixels"] = 13; }));
  assert(!compatible([](JsonDocument& d) { d["led"]["outputs"][0]["direction"] = "reverse"; }));
  assert(!compatible([](JsonDocument& d) { d["zones"][0]["ranges"][0]["count"] = 10; }));
  assert(!compatible([](JsonDocument& d) { d["zones"][0]["id"] = "other"; }));
  assert(!compatible([](JsonDocument& d) { d["zones"][0]["sourceOnly"] = true; }));
  assert(!compatible([](JsonDocument& d) { d["wifi"]["hostname"] = "other"; }));
  assert(!compatible([](JsonDocument& d) { d["playlist"]["enabled"] = true; }));
  assert(!compatible([](JsonDocument& d) { d["futureSetting"] = true; }));
  assert(!compatible([](JsonDocument& d) { d["futureSetting"] = nullptr; }));
  assert(!compatible([](JsonDocument& d) { d.remove("zones"); }));
  assert(!compatible([](JsonDocument& d) { d["looks"][0]["mode"] = "sequence"; }));
  assert(!compatible([](JsonDocument& d) { d["looks"][0]["recipe"]["id"] = "x"; }));
  assert(!compatible([](JsonDocument& d) { d["looks"][0]["zoneSet"] = 1; }));
  assert(!compatible([](JsonDocument& d) { d["projectFingerprint"] = "1234567890abcdef"; }));
}

// Exercise the actual order of the two-slot protocol. The original slot and
// in-memory look must survive every failed operation, including an activation
// failure after a successful pointer flip. A failed rollback is never OK.
static void checkCommit() {
  using R = LiveLookResult;
  for (int failed = 0; failed <= 9; ++failed) {
    uint8_t selected = 0;
    std::string slots[] = {"previous", ""};
    std::string playing = slots[0];
    int changes = 0, authorizations = 0;
    const R result = commitLiveLook(
      [&]() {
        ++authorizations;
        return !(failed == 1 || (failed == 4 && authorizations == 2) ||
                 (failed == 9 && authorizations == 3));
      },
      [&]() {
        assert(selected == 0 && playing == "previous");
        if (failed == 2) return false;
        slots[1] = failed == 3 ? "partial" : "next";
        return slots[1] == "next";
      },
      [&](bool forward) {
        ++changes;
        if (failed == 5 && forward) return false;
        if (failed == 8 && !forward) return false;
        selected = forward ? 1 : 0;
        return failed != 6 || !forward;  // pointer written, verification failed
      },
      [&]() {
        assert(selected == 1 && slots[selected] == "next");
        if (failed == 7 || failed == 8) return false;
        playing = slots[selected];
        return true;
      });
    assert(slots[0] == "previous");
    assert((result == R::Saved) == (failed == 0));
    assert((result == R::RecoveryRequired) == (failed == 8));
    assert((result == R::Conflict) == (failed == 1 || failed == 4 || failed == 9));
    assert(playing == (failed ? "previous" : "next"));
    if (failed != 8) assert(playing == slots[selected]);
    assert(changes == (failed == 0 ? 1 : failed < 5 ? 0 : 2));
  }
}

int main(int argc, char** argv) {
  checkAuthority();
  assert(argc % 2 == 1);
  for (int arg = 1; arg < argc; arg += 2) checkPair(argv[arg], argv[arg+1]);
  checkIdentity();
  checkCommit();
  assert(liveLookGeneration("1") == 1);
  assert(liveLookGeneration("4294967295") == UINT32_MAX);
  for (const char* text : {"", "0", "-1", "+1", "2.1", "4294967296", "1x", " 3", "001"})
    assert(!liveLookGeneration(text));
}
