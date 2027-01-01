#include <cassert>
#include <cstring>
#include <map>
#include <utility>
#include <ArduinoJson.h>
#include "media-upload-host/mbedtls/base64.h"
#include "LightweaverHttpFrameStream.h"
#include "LightweaverOwnerCapability.h"
#include "LightweaverFrameSourcePolicy.h"
#include "LightweaverClientPolicy.h"

class WebServer {
 public:
  std::map<String, String> headers;
  int status = 0;
  JsonDocument reply;
  String host = "card.local";
  String header(const char* key) const { return headers.at(key); }
  String hostHeader() const { return host; }
  String uri() const { return "/api/stream/lease"; }
  void sendHeader(const char*, const String&) {}
  void send(int code, const char*, const String& text) {
    status = code;
    assert(!deserializeJson(reply, text));
  }
} server;
struct Project {
  bool ready = true;
  String head = "head";
  bool staging = false;
  bool available() const { return ready; }
  bool stagingActive() const { return staging; }
  String currentHead() const { return head; }
} repo;
static uint32_t now;
static uint8_t source;
static bool ready, updating, probation, canWrite;
static uint16_t total;
static int writes, stops;
static uint8_t expected[] = {1, 2, 3};
String runtimeCardId() { return "card"; }
String runtimeBootId() { return "boot"; }
String runtimeNetworkIdentity() { return "station"; }
uint32_t millis() { return now; }
uint32_t esp_random() { return 123; }
bool runtimeLiveLookAvailable() { return ready; }
bool runtimeCanContinueStudioFrame() { return ready; }
bool controllerProofCurrent(WebServer& web) {
  return web.header("X-Lightweaver-Controller") == "studio-controller-123" &&
         web.header("X-Lightweaver-Controller-Generation") == "5";
}
bool lightweaverFirmwareBootProbationActive() { return probation; }
bool lightweaverFirmwareUpdateActive() { return updating; }
bool lightweaverCardStudioMutationsEnabled() { return true; }
String lightweaverCardStudioValidationError() { return "refused"; }
bool corsOriginAllowed(const String& s) { return s == "origin"; }
void lightweaverCrashNoteActivity(const char*) {}
Project& lightweaverProjectRepository() { return repo; }
uint8_t runtimeFrameSource() { return source; }
uint16_t runtimeFrameReadbackPixelTotal() { return total; }
bool runtimeWriteHttpFrame(uint16_t start, const uint8_t* rgb, size_t count, bool physical) {
  if (!canWrite) return false;
  assert(!start && physical && count == total);
  for (size_t i = 0; i < count; ++i) {
    assert(memcmp(rgb + i * 3, expected, sizeof(expected)) == 0);
  }
  ++writes;
  source = LW_SRC_HTTP_PHYSICAL;
  return true;
}
#include "lease-frame.inc"
void stopLightweaverHttpFrameStream() { ++stops; g_streamLeaseActive = false; }

static JsonDocument lease(uint16_t pixels = 12, const String& head = "head") {
  g_streamServer = &server;
  g_streamLeaseActive = false;
  g_streamBinding = {};
  g_streamLeaseId.clear();
  g_streamWindowId.clear();
  g_streamScreen.clear();
  g_streamNextSequence = 1;
  g_streamExpiresAtMs = 0;
  server.host = "card.local";
  server.headers = {{"Origin", "origin"}, {"X-Lightweaver-Card-Id", "card"},
                    {"X-Lightweaver-Boot-Id", "boot"},
                    {"X-Lightweaver-Controller", "studio-controller-123"},
                    {"X-Lightweaver-Controller-Generation", "5"}};
  repo = {true, head, false};
  now = 10;
  ready = canWrite = true;
  updating = probation = false;
  stops = writes = 0;
  total = pixels;
  source = LW_SRC_INTERNAL;
  const LightweaverOwnerBinding binding{"card", "boot", "origin", "card.local",
                                        "station", "session", 2, head};
  assert(lightweaverOwnerCapability().issue(binding, "grant", now));
  JsonDocument doc;
  doc["cardId"] = "card";
  doc["bootId"] = "boot";
  doc["ownerSessionId"] = "session";
  doc["operationGeneration"] = 2;
  doc["host"] = "card.local";
  doc["windowId"] = "window";
  doc["screen"] = "patterns";
  doc["expectedHead"] = head;
  doc["capability"] = "grant";
  doc["start"] = 0;
  doc["lwPhysical"] = 1;
  doc["sequence"] = 1;
  String encoded;
  for (uint16_t i = 0; i < pixels; ++i) encoded += "AQID";
  doc["rgbBase64"] = encoded;
  return doc;
}

static void send(const JsonDocument& body, bool frame = false) {
  server.status = 0;
  server.reply.clear();
  g_streamBodyLength = measureJson(body);
  assert(g_streamBodyLength <= LW_HTTP_STREAM_MAX_BODY_BYTES);
  assert(serializeJson(body, g_streamBody) == g_streamBodyLength);
  g_streamBodyReady = true;
  if (frame) handleFrame();
  else handleLease();
  assert(server.status > 0);
}

template <class Edit>
static void refused(Edit edit) {
  auto body = lease();
  edit(body);
  const uint8_t before = source;
  send(body);
  assert(server.status >= 400 && server.reply["ok"] == false);
  assert(!writes && !stops && source == before && !g_streamLeaseActive);
  assert(g_streamNextSequence == 1 && g_streamLeaseId.empty() && !g_streamExpiresAtMs);
}

static JsonDocument solid(uint16_t count = 12) {
  auto doc = lease(count);
  send(doc);
  assert(server.status == 200 && writes == 1);
  doc.remove("windowId");
  doc.remove("screen");
  doc.remove("rgbBase64");
  doc["leaseId"] = g_streamLeaseId;
  doc["solidRgb"] = "010203";
  doc["pixelCount"] = count;
  doc["sequence"] = 2;
  ++now;
  return doc;
}

template <class Edit>
static void solidRefused(Edit edit) {
  auto doc = solid();
  edit(doc);
  const auto oldSource = source;
  const auto oldSequence = g_streamNextSequence;
  const auto expires = g_streamExpiresAtMs;
  const auto id = g_streamLeaseId;
  send(doc, true);
  assert(server.status >= 400 && server.reply["ok"] == false);
  assert(writes == 1 && !stops && source == oldSource && g_streamLeaseActive);
  assert(g_streamNextSequence == oldSequence && g_streamLeaseId == id && g_streamExpiresAtMs == expires);
}

static void checkSolid() {
  for (uint16_t count : {6, 12, 553, 640}) {
    auto doc = solid(count);
    const auto id = g_streamLeaseId;
    send(doc, true);
    assert(server.status == 200 && writes == 2 && !stops && server.reply["solidFrame"] == true);
    assert(server.reply["ok"] == true && server.reply["acceptedPixels"] == count);
    assert(server.reply["acceptedSequence"] == 2 && server.reply["nextSequence"] == 3);
    assert(server.reply["expiresInMs"] == 6000 && g_streamExpiresAtMs == now + 6000);
    assert(server.reply["leaseId"] == id && server.reply["cardId"] == "card" && server.reply["bootId"] == "boot");
    send(doc, true);
    assert(server.status == 409 && writes == 2 && g_streamNextSequence == 3 && !stops);
    expected[0] = 255; expected[1] = 128; expected[2] = 0;
    doc["solidRgb"] = "FF8000";
    doc["sequence"] = 3;
    send(doc, true);
    assert(server.status == 200 && writes == 3 && g_streamNextSequence == 4);
    expected[0] = 1; expected[1] = 2; expected[2] = 3;
    doc.remove("pixelCount"); doc.remove("solidRgb");
    doc["sequence"] = 4;
    String bytes;
    for (uint16_t i = 0; i < count; ++i) bytes += "AQID";
    doc["rgbBase64"] = bytes;
    send(doc, true);
    assert(server.status == 200 && writes == 4 && g_streamNextSequence == 5 && server.reply["solidFrame"].isNull());
  }
  for (auto key : {"cardId", "bootId", "host", "ownerSessionId", "leaseId", "expectedHead",
                   "capability", "operationGeneration", "sequence", "lwPhysical", "start",
                   "pixelCount", "solidRgb"}) {
    solidRefused([&](JsonDocument& d) { d.remove(key); });
    solidRefused([&](JsonDocument& d) { d[key] = nullptr; });
  }
  for (auto key : {"cardId", "bootId", "host", "ownerSessionId", "leaseId", "expectedHead", "capability"})
    solidRefused([&](JsonDocument& d) { d[key] = "other"; });
  for (auto key : {"pixels", "rgbBase64", "seg", "brightness", "extra", "windowId", "screen"})
    solidRefused([&](JsonDocument& d) { d[key] = ""; });
  for (auto invalid : {"ff0000", "#112233", "0", "00000Z", "1234567", "FF00 0"})
    solidRefused([&](JsonDocument& d) { d["solidRgb"] = invalid; });
  solidRefused([](JsonDocument& d) { d["solidRgb"] = String("010203\0bad", 10); });
  solidRefused([](JsonDocument& d) { d["pixelCount"] = 11; });
  solidRefused([](JsonDocument& d) { d["pixelCount"] = "12"; });
  solidRefused([](JsonDocument& d) { d["pixelCount"] = 641; total = 641; });
  solidRefused([](JsonDocument& d) { d["lwPhysical"] = 0; });
  solidRefused([](JsonDocument& d) { d["start"] = 1; });
  solidRefused([](JsonDocument& d) { d["operationGeneration"] = 3; });
  solidRefused([](JsonDocument& d) { d["sequence"] = g_streamNextSequence = UINT32_MAX; });
  solidRefused([](JsonDocument&) { g_streamWindowId.clear(); });
  solidRefused([](JsonDocument&) { g_streamScreen.clear(); });
  solidRefused([](JsonDocument&) { repo.head = "other"; });
  solidRefused([](JsonDocument&) { repo.staging = true; });
  solidRefused([](JsonDocument&) { lightweaverOwnerCapability().revoke(); });
  solidRefused([](JsonDocument&) { server.headers["X-Lightweaver-Card-Id"] = "other"; });
  solidRefused([](JsonDocument&) { server.headers["X-Lightweaver-Boot-Id"] = "other"; });
  solidRefused([](JsonDocument&) { server.headers["X-Lightweaver-Controller"].clear(); });
  solidRefused([](JsonDocument&) { server.headers["X-Lightweaver-Controller-Generation"] = "4"; });
  solidRefused([](JsonDocument&) { ready = false; });
  solidRefused([](JsonDocument&) { updating = true; });
  solidRefused([](JsonDocument&) { probation = true; });
  solidRefused([](JsonDocument&) { canWrite = false; });
  for (const uint8_t other : {LW_SRC_ARTNET, LW_SRC_WLED_REALTIME, LW_SRC_STUDIO_PHYSICAL,
                              LW_SRC_HTTP, LW_SRC_INTERNAL})
    solidRefused([&](JsonDocument&) { source = other; });
  // A renewed capability for the same owner can continue the existing
  // lease. The earlier token cannot draw or advance its sequence.
  auto renewed = solid(553);
  const auto id = g_streamLeaseId;
  const LightweaverOwnerBinding owner{"card", "boot", "origin", "card.local",
                                     "station", "session", 2, "head"};
  assert(lightweaverOwnerCapability().issue(owner, "renewed", now));
  send(renewed, true);
  assert(server.status == 403 && writes == 1 && !stops && g_streamNextSequence == 2);
  renewed["capability"] = "renewed";
  send(renewed, true);
  assert(server.status == 200 && writes == 2 && g_streamNextSequence == 3 && g_streamLeaseId == id);
  for (const char* key : {"solidRgb", "pixelCount"}) {
    refused([&](JsonDocument& d) {
      for (auto prior : {"start", "sequence", "lwPhysical", "rgbBase64"}) d.remove(prior);
      d[key] = "000000";
    });
  }
}

int main() {
  checkSolid();
  for (uint16_t count : {1, 12, 553, 640}) {
    auto doc = lease(count, count == 1 ? "" : "head");
    send(doc);
    assert(server.status == 200 && server.reply["ok"] == true);
    assert(writes == 1 && !stops && g_streamLeaseActive);
    assert(g_streamWindowId == "window" && g_streamScreen == "patterns");
    assert(g_streamLeaseId.size() == 32 && server.reply["leaseId"] == g_streamLeaseId);
    assert(server.reply["acceptedSequence"] == 1 && server.reply["nextSequence"] == 2);
    assert(server.reply["cardId"] == "card" && server.reply["bootId"] == "boot");
    assert(server.reply["expiresInMs"] == 6000 && server.reply["maxRgbBase64Pixels"] == 640);
    assert(server.reply["acceptedPixels"] == count);
    assert(server.reply["solidFrameVersion"] == 1);
    const auto priorLease = g_streamLeaseId;
    const auto expires = g_streamExpiresAtMs;
    ++now;
    send(doc);  // a lost answer cannot replay the combined first frame
    assert(server.status == 409 && writes == 1 && !stops && g_streamLeaseId == priorLease);
    assert(g_streamExpiresAtMs == expires && g_streamNextSequence == 2);
    doc["ownerSessionId"] = "other";
    send(doc);
    assert(server.status >= 400 && g_streamBinding.ownerSessionId == "session");
    assert(g_streamExpiresAtMs == expires && g_streamNextSequence == 2 && writes == 1 && !stops);
    doc["ownerSessionId"] = "session";
    doc["leaseId"] = priorLease;
    send(doc, true);
    assert(server.status == 409 && writes == 1);
    doc["sequence"] = 2;
    send(doc, true);
    assert(server.status == 200 && writes == 2 && server.reply["nextSequence"] == 3);
  }
  for (const char* key : {"start", "sequence", "lwPhysical", "rgbBase64", "screen", "windowId",
                          "cardId", "bootId", "capability", "host", "ownerSessionId",
                          "operationGeneration", "expectedHead"}) {
    refused([&](JsonDocument& d) { d.remove(key); });
    refused([&](JsonDocument& d) { d[key] = nullptr; });
  }
  for (const char* key : {"cardId", "bootId", "capability", "host", "ownerSessionId", "expectedHead"})
    refused([&](JsonDocument& d) { d[key] = "other"; });
  for (auto key : {"leaseId", "seg", "pixels", "futureMode"})
    refused([&](JsonDocument& d) { d[key] = 0; });
  for (const uint8_t other : {LW_SRC_ARTNET, LW_SRC_WLED_REALTIME, LW_SRC_STUDIO_PHYSICAL,
                              LW_SRC_HTTP, LW_SRC_HTTP_PHYSICAL})
    refused([&](JsonDocument&) { source = other; });
  refused([](JsonDocument& d) { d["sequence"] = 2; });
  refused([](JsonDocument& d) { d["operationGeneration"] = "2"; });
  refused([](JsonDocument& d) { d["start"] = 1; });
  refused([](JsonDocument& d) { d["lwPhysical"] = true; });
  refused([](JsonDocument& d) { d["rgbBase64"] = String(48, '='); });
  refused([](JsonDocument& d) { d["rgbBase64"] = String(48, '$'); });
  refused([](JsonDocument& d) { d["rgbBase64"] = String(44, 'A'); });
  refused([](JsonDocument& d) { d["rgbBase64"] = String(52, 'A'); });
  refused([](JsonDocument& d) { d["rgbBase64"] = String(641 * 4, 'A'); total = 641; });
  refused([](JsonDocument& d) { d["windowId"] = String(41, 'x'); });
  refused([](JsonDocument& d) { d["screen"] = "bad\nlabel"; });
  refused([](JsonDocument&) { ready = false; });
  refused([](JsonDocument&) { probation = true; });
  refused([](JsonDocument&) { updating = true; });
  refused([](JsonDocument&) { canWrite = false; });
  refused([](JsonDocument&) { repo.ready = false; });
  refused([](JsonDocument&) { repo.staging = true; });
  refused([](JsonDocument&) { repo.head = "changed"; });
  refused([](JsonDocument&) { now = 61000; });
  refused([](JsonDocument&) { server.headers["X-Lightweaver-Card-Id"] = "other"; });
  refused([](JsonDocument&) { server.headers["X-Lightweaver-Boot-Id"].clear(); });
  refused([](JsonDocument&) { server.headers["X-Lightweaver-Controller"] = "other"; });
  refused([](JsonDocument&) { server.headers["X-Lightweaver-Controller-Generation"].clear(); });
  refused([](JsonDocument& d) { d["windowId"] = "studio-controller-123"; });
  refused([](JsonDocument& d) { d["screen"] = "test-studio-controller-123"; });
  refused([](JsonDocument&) { server.headers["Origin"] = "other"; });
  refused([](JsonDocument&) { server.host = "other"; });
  auto legacy = lease();
  for (const char* key : {"start", "sequence", "lwPhysical", "rgbBase64", "screen", "windowId"})
    legacy.remove(key);
  send(legacy);
  assert(server.status == 200 && !writes && !stops && g_streamLeaseActive);
  assert(server.reply["nextSequence"] == 1 && server.reply["acceptedSequence"].isNull());
  assert(server.reply["solidFrameVersion"] == 1);
  legacy["windowId"] = "studio-controller-123";
  legacy["screen"] = "test-studio-controller-123";
  send(legacy);
  assert(server.status == 200 && g_streamWindowId.empty() && g_streamScreen.empty());
}
