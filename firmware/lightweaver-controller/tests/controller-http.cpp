// Exercise the real bounded owner/controller endpoint and the guard used by
// regular and raw handlers, using in-memory files and no devices.
#include <cassert>
#include <WebServer.h>
#include "LightweaverController.h"
#include "LightweaverFrameSource.h"
#include "LightweaverOwnerCapability.h"
#include "LightweaverProjectRepository.h"

static fs::FS LittleFS;
#include "project-staging.inc"

uint32_t g_hostMillis = 1000;
static ControllerJob job = ControllerJob::None;
static bool probation = false, mutationsEnabled = true;
bool lightweaverFirmwareBootProbationActive() { return probation; }
bool lightweaverCardStudioMutationsEnabled() { return mutationsEnabled; }
static bool usbFence = false;
static bool discovery = false, httpLease = false, streaming = false, media = false;
bool lightweaverWifiJoinInFlight() { return usbFence; }
bool runtimeWiringDiscoveryActive() { return discovery; }
bool lightweaverHttpFrameStreamActive() { return httpLease; }
bool frameSourceIsStreaming() { return streaming; }
static unsigned retired = 0;
static const char* first = "controller-first-1234";
static const char* second = "controller-second-987";
static String boot = "boot-1";
String runtimeCardId() { return "lw-001122334455"; }
String runtimeBootId() { return boot; }
String runtimeNetworkIdentity() { return "station:host"; }
bool corsOriginAllowed(const String& origin) { return origin == "https://led.mandalacodes.com"; }
bool lightweaverMediaControllerBusy(uint32_t) { return media; }
ControllerJob runtimeControllerJob() { return job; }
FrameSource frameSourceActive() { return FRAME_INTERNAL; }
void runtimeCancelStream() {}
void stopLightweaverHttpFrameStream() { ++retired; }
void lightweaverCrashNoteActivity(const char*) {}
bool LightweaverProjectRepository::begin(String& head, bool) {
  head_.current = head;
  head_.knownGood = "previous";
  available_ = true;
  return true;
}
LightweaverProjectRepository& lightweaverProjectRepository() {
  static LightweaverProjectRepository repository;
  return repository;
}

static void headers(WebServer& web, const char* id, const char* generation) {
  web.requestHeaders = {{"X-Lightweaver-Controller", id}, {"X-Lightweaver-Controller-Generation", generation},
      {"X-Lightweaver-Card-Id", runtimeCardId()}, {"X-Lightweaver-Boot-Id", boot}};
}

static JsonDocument submit(WebServer& web, const char* action, const char* id, unsigned generation,
                           int code, const char* head = "head-a", const char* label = "Desk", bool busy = false,
                           const char* source = nullptr) {
  JsonDocument doc;
  doc["controllerId"] = id;
  doc["action"] = action;
  doc["expectedGeneration"] = generation;
  doc["expectedProjectHead"] = head;
  doc["cardId"] = runtimeCardId();
  doc["bootId"] = boot;
  doc["label"] = label;
  doc["screen"] = "Patterns";
  if (source) doc["source"] = source;
  if (busy) doc["busy"] = true;
  String body;
  serializeJson(doc, body);
  web.post("/api/controller", body.c_str());
  if (web.status != code) std::fprintf(stderr, "%s at generation %u returned HTTP %d, expected %d\n", action, generation, web.status, code);
  assert(web.status == code);
  assert(!strstr(web.body.c_str(), first) && !strstr(web.body.c_str(), second));
  assert(!deserializeJson(doc, web.body.c_str()));
  if (code == 403) return doc;
  assert(doc["controller"]["active"].is<bool>() && doc["controller"]["busy"].is<bool>());
  return doc;
}

static void startUpload() {
  auto& repo = lightweaverProjectRepository();
  const String hash(std::string(64, 'a'));
  String message;
  assert(repo.beginStaging("tree", 8, 4, hash, hash, "head-a", message));
  reportProjectResult(true, "/api/projects/begin");
  assert(repo.stagingActive());
}

static void checkAbandonedUpload() {
  auto& repo = lightweaverProjectRepository();
  LittleFS.files = {{"/lw-config/installed", "saved look"},
                    {"/lw-projects/immutable-current.json", "current"},
                    {"/lw-projects/immutable-previous.json", "previous"},
                    {LW_PROJECT_HEAD_PATH, "valid head"}};
  // Leave just enough quota for one eight-byte upload. Even a torn first
  // chunk would block a new begin() because preflight precedes cleanup.
  const size_t occupied = repo.quotaBytes() - LW_PROJECT_RECOVERY_HEADROOM_BYTES - 8 - repo.usedBytes();
  LittleFS.files["/existing-media"] = std::string(occupied, 'x');
  const auto originals = LittleFS.files;
  g_hostMillis = UINT32_MAX - 1000;
  startUpload();
  assert(!strcmp(controllerUsbWifiBusyReason(), "project-upload"));
  g_hostMillis += LW_OWNER_CAPABILITY_TTL_MS - 1;
  pollController();
  assert(repo.stagingActive());
  const uint8_t chunk[] = {1, 2, 3, 4};
  String message;
  assert(repo.appendChunk(0, chunk, sizeof(chunk), message));
  reportProjectResult(true, "/api/projects/chunk");
  g_hostMillis += LW_OWNER_CAPABILITY_TTL_MS - 1;
  assert(!repo.appendChunk(0, chunk, sizeof(chunk), message));  // refused, no progress
  reportProjectResult(false, "/api/projects/chunk");
  assert(!strcmp(controllerUsbWifiBusyReason(), "project-upload"));
  assert(LittleFS.files.at(LW_PROJECT_STAGING_PATH).size() == sizeof(chunk));
  assert(!repo.preflight("tree", 8, "head-a", message));
  LittleFS.files[LW_PROJECT_HEAD_TMP_PATH] = "interrupted";
  ++g_hostMillis;
  pollController();  // legacy transfer with no active controller lease
  assert(!repo.stagingActive());
  assert(LittleFS.files == originals);
  assert(repo.currentHead() == "head-a" && repo.head().knownGood == "previous");
  assert(!repo.appendChunk(1, chunk, sizeof(chunk), message));
  assert(repo.preflight("tree", 8, "head-a", message));
  assert(!repo.preflight("tree", 8, "stale", message));
  assert(!controllerUsbWifiBusyReason());

  startUpload();
  g_hostMillis += LW_OWNER_CAPABILITY_TTL_MS;
  job = ControllerJob::Firmware;
  pollController();
  assert(repo.stagingActive());
  job = ControllerJob::None;
  probation = true;
  assert(!strcmp(controllerUsbWifiBusyReason(), "project-upload"));
  assert(repo.stagingActive());
  probation = false;
  mutationsEnabled = false;
  pollController();
  assert(repo.stagingActive());
  mutationsEnabled = true;
  assert(!controllerUsbWifiBusyReason());
  assert(!repo.stagingActive() && LittleFS.files == originals);

  // A successful commit closes its job. No timer may clean a future file.
  startUpload();
  repo.cleanupAbandonedStaging();
  reportProjectResult(true, "/api/projects/commit");
  LittleFS.files[LW_PROJECT_HEAD_TMP_PATH] = "unrelated";
  noteControllerJob(ControllerJob::Candidate);
  g_hostMillis += LW_OWNER_CAPABILITY_TTL_MS;
  pollController();
  assert(!controllerUsbWifiBusyReason());
  assert(LittleFS.files.at(LW_PROJECT_HEAD_TMP_PATH) == "unrelated");
  LittleFS.files.erase(LW_PROJECT_HEAD_TMP_PATH);
}

int main() {
  String head = "head-a";
  lightweaverProjectRepository().begin(head);
  WebServer web;
  registerLightweaverOwnerCapability(web);
  usbFence = true;  // Credentials accepted, station stopped, no new generation yet.
  assert(submit(web, "claim", first, 0, 409)["reason"] == "controller-busy");
  web.route("/api/control");
  assert(!admitControllerMutation(web));
  assert(!controllerProofCurrent(web));
  usbFence = false;
  const auto claim = submit(web, "claim", first, 0, 200, "head-a", "Desk", false, "Tree · Evening");
  assert(!strcmp(controllerUsbWifiBusyReason(), "controller-held"));
  assert(claim["controller"]["active"] && claim["controller"]["generation"] == 1);
  assert(claim["controller"]["source"] == "Tree · Evening");
  JsonDocument live;
  writeControllerStatus(live);
  assert(live["controller"]["source"] == "Tree · Evening");
  assert(submit(web, "renew", first, 1, 200)["controller"]["source"] == "Tree · Evening");
  const auto renewSource = [&](const char* source, int code) {
    return submit(web, "renew", first, 1, code, "head-a", "Desk", false, source);
  };
  assert(renewSource("", 200)["controller"]["source"] == "");
  std::string full;
  for (int i = 0; i < 32; ++i) full += "雪";
  assert(renewSource(full.c_str(), 200)["controller"]["source"] == full.c_str());
  const auto tooLong = full + "!";
  for (const char* invalid : {tooLong.c_str(), "line\nbreak", "bad\x7f", "bad\xC0\x80", "truncated\xE2", first}) {
    assert(renewSource(invalid, 400)["controller"]["source"] == full.c_str());
  }
  for (const char* bad : {"true", "null", "{}", "[]", R"("hidden\u0000tail")"}) {
    const std::string body = R"({"action":"renew","cardId":"lw-001122334455","bootId":"boot-1","expectedGeneration":1,"expectedProjectHead":"head-a","controllerId":")"
        + std::string(first) + R"(","source":)" + bad + "}";
    web.post("/api/controller", body);
    assert(web.status == 400);
  }
  assert(submit(web, "take", second, 1, 400, "head-a", "Desk", false, first)["controller"]["source"] == full.c_str());
  assert(submit(web, "renew", first, 1, 200)["controller"]["source"] == full.c_str());
  assert(submit(web, "claim", second, 1, 409)["reason"] == "controller-held");
  assert(submit(web, "take", second, 1, 409, "stale")["reason"] == "binding-changed");
  assert(retired == 1);
  const char* routes[] = {"/api/owner/capability", "/api/control", "/api/config", "/api/stream/lease",
      "/api/stream/frame", "/api/stream/stop", "/api/wiring/candidate", "/api/projects/commit",
      "/api/media/chunk", "/api/reboot", "/api/update/begin", "/api/day", "/json/state"};
  for (const char* uri : routes) {
    web.route(uri);
    web.requestHeaders.clear();
    assert(!admitControllerMutation(web));
    assert(!controllerProofCurrent(web));
    headers(web, second, "1");
    assert(!admitControllerMutation(web));
    assert(!controllerProofCurrent(web));
    headers(web, first, "1");
    assert(admitControllerMutation(web));
    assert(controllerProofCurrent(web));
    for (const char* bad : {"01", "1.0", "4294967297", "-1", "1junk", ""}) {
      headers(web, first, bad); assert(!admitControllerMutation(web));
      assert(!controllerProofCurrent(web));
    }
    headers(web, first, "1"); web.requestHeaders["X-Lightweaver-Boot-Id"] = "old";
    assert(!admitControllerMutation(web));
    assert(!controllerProofCurrent(web));
    headers(web, first, "1"); web.requestHeaders["X-Lightweaver-Card-Id"] = "lw-ffeeddccbbaa";
    assert(!admitControllerMutation(web));
    assert(!controllerProofCurrent(web));
  }
  headers(web, first, "1");
  usbFence = true; assert(!controllerProofCurrent(web)); usbFence = false;
  discovery = true; assert(!controllerProofCurrent(web)); discovery = false;
  media = true; assert(!controllerProofCurrent(web)); media = false;
  assert(controllerProofCurrent(web));
  web.route("/api/owner/capability");
  assert(admitControllerMutation(web));
  web.post("/api/owner/capability", R"({"cardId":"lw-001122334455","bootId":"boot-1","expectedProjectHead":"head-a","ownerSessionId":"session","operationGeneration":1})");
  assert(web.status == 200 && lightweaverOwnerCapability().active(millis()));
  const auto epoch = lightweaverOwnerCapability().leaseEpoch();
  web.post("/api/owner/capability", R"({"cardId":"other","bootId":"old","expectedProjectHead":"head-a"})");
  assert(web.status == 409 && lightweaverOwnerCapability().active(millis()));
  assert(lightweaverOwnerCapability().leaseEpoch() == epoch);
  JsonDocument frame;
  frame["controllerId"] = first;
  frame["generation"] = 1;
  frame["cardId"] = runtimeCardId();
  frame["bootId"] = boot;
  assert(admitControllerFrame(frame.as<JsonVariantConst>()));
  for (auto busy : {ControllerJob::Wiring, ControllerJob::Firmware, ControllerJob::Joining, ControllerJob::Restart}) {
    job = busy;
    assert(submit(web, "take", second, 1, 409)["reason"] == "controller-busy");
    assert(submit(web, "release", first, 1, 409)["reason"] == "controller-busy");
    assert(submit(web, "renew", first, 1, 200)["controller"]["busy"]);
    assert(!admitControllerFrame(frame.as<JsonVariantConst>()));
    assert(!controllerProofCurrent(web));
  }
  job = ControllerJob::None;
  noteControllerJob(ControllerJob::Project);
  web.route("/api/projects/chunk"); assert(admitControllerMutation(web));
  assert(!controllerProofCurrent(web));
  web.route("/api/control"); assert(!admitControllerMutation(web));
  noteControllerJob(ControllerJob::Project, true);
  const auto taken = submit(web, "take", second, 1, 200);
  assert(taken["controller"]["generation"] == 2 && taken["controller"]["source"] == "");
  assert(!admitControllerFrame(frame.as<JsonVariantConst>()));
  assert(!lightweaverOwnerCapability().active(millis()));
  assert(submit(web, "take", first, 2, 200, "head-a", "Desk", false, "Mandala")["controller"]["generation"] == 3);
  assert(submit(web, "release", first, 1, 409)["reason"] == "controller-changed");
  web.route("/api/stream/stop"); assert(!admitControllerMutation(web));
  assert(!admitControllerFrame(frame.as<JsonVariantConst>()));
  headers(web, first, "3");
  assert(admitControllerMutation(web));
  assert(controllerProofCurrent(web));
  assert(submit(web, "renew", first, 3, 400, "head-a", first)["reason"] == "controller-invalid");
  g_hostMillis += 15001;
  assert(!controllerProofCurrent(web));
  pollController();
  web.route("/api/stream/stop");
  assert(!admitControllerMutation(web));
  JsonDocument status;
  writeControllerStatus(status);
  assert(!status["controller"]["active"].as<bool>());
  assert(status["controller"]["generation"] == 4);
  assert(status["controller"]["source"] == "");
  assert(status["capabilities"]["controllerLease"] == 1);
  assert(retired == 4);
  assert(!controllerUsbWifiBusyReason());
  web.requestHeaders.clear();
  assert(admitControllerMutation(web));
  assert(!controllerProofCurrent(web)); // idle legacy access is not an accelerated command
  job = ControllerJob::Wiring;
  web.route("/api/control"); assert(!admitControllerMutation(web));
  web.route("/api/wiring/confirm"); assert(admitControllerMutation(web));
  job = ControllerJob::None;
  web.requestHeaders["Origin"] = "https://light.mandalacodes.com.invalid";
  submit(web, "claim", first, 4, 403);
  web.requestHeaders["Origin"] = "https://light.mandalacodes.com";
  submit(web, "claim", first, 4, 403, "head-a", "Player", true);
  assert(submit(web, "claim", first, 4, 200)["controller"]["generation"] == 5);
  submit(web, "take", second, 5, 403);
  submit(web, "renew", first, 5, 403, "head-a", "Player", true);
  assert(submit(web, "renew", first, 5, 200, "head-a", "Player", false, "Fire")["controller"]["source"] == "Fire");
  const auto released = submit(web, "release", first, 5, 200);
  assert(released["controller"]["generation"] == 6 && released["controller"]["source"] == "");
  web.requestHeaders.clear();
  assert(submit(web, "claim", second, 6, 200)["controller"]["generation"] == 7);
  web.requestHeaders["Origin"] = "https://light.mandalacodes.com";
  submit(web, "take", first, 7, 403);
  assert(submit(web, "claim", first, 7, 409)["reason"] == "controller-held");
  assert(submit(web, "release", first, 7, 409)["reason"] == "controller-held");
  web.requestHeaders.clear();
  assert(submit(web, "renew", second, 7, 200)["controller"]["generation"] == 7);
  submit(web, "renew", second, 7, 200, "head-a", "Desk", true);
  assert(!strcmp(controllerUsbWifiBusyReason(), "controller-busy"));
  g_hostMillis += 15001;
  assert(!controllerUsbWifiBusyReason()); // crashed controller releases its visual hold
  for (auto pending : {ControllerJob::Wiring, ControllerJob::Restart, ControllerJob::Firmware, ControllerJob::Joining}) {
    job = pending;
    assert(!strcmp(controllerUsbWifiBusyReason(), pending == ControllerJob::Wiring ? "wiring-check"
        : pending == ControllerJob::Restart ? "restarting" : pending == ControllerJob::Firmware ? "firmware-update" : "wifi-joining"));
  }
  job = ControllerJob::None;
  noteControllerJob(ControllerJob::Candidate);
  assert(!strcmp(controllerUsbWifiBusyReason(), "wiring-candidate"));
  noteControllerJob(ControllerJob::Candidate, true);
  checkAbandonedUpload();
  discovery = true; assert(!strcmp(controllerUsbWifiBusyReason(), "discovery")); discovery = false;
  media = true; assert(!strcmp(controllerUsbWifiBusyReason(), "media-upload")); media = false;
  httpLease = true; assert(!strcmp(controllerUsbWifiBusyReason(), "live-stream")); httpLease = false;
  streaming = true; assert(!strcmp(controllerUsbWifiBusyReason(), "live-stream")); streaming = false;
  web.post("/api/owner/capability", R"({"cardId":"lw-001122334455","bootId":"boot-1","expectedProjectHead":"head-a","ownerSessionId":"session","operationGeneration":1})");
  assert(web.status == 200 && lightweaverOwnerCapability().active(millis()));
  assert(!controllerUsbWifiBusyReason()); // opening a read-only layout isn't a controller claim
  retireUsbWifiAuthority();
  assert(!lightweaverOwnerCapability().active(millis()));
  assert(submit(web, "claim", first, 8, 409)["reason"] == "controller-changed");
  assert(submit(web, "claim", first, 9, 200)["controller"]["active"]);
  // A controller renewal keeps its lease but is not project progress.
  startUpload();
  g_hostMillis += LW_OWNER_CAPABILITY_TTL_MS - 5000;
  assert(submit(web, "renew", first, 10, 200)["controller"]["busy"]);
  g_hostMillis += 5000;
  pollController();
  assert(!lightweaverProjectRepository().stagingActive());
  web.route("/api/projects/begin");
  headers(web, second, "10");
  assert(!admitControllerMutation(web));
  headers(web, first, "10");
  assert(admitControllerMutation(web));
  assert(controllerProofCurrent(web));
  delete web.handler;
}
