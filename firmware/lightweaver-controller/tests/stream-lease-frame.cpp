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
String runtimeCardId() { return "card"; }
String runtimeBootId() { return "boot"; }
String runtimeNetworkIdentity() { return "station"; }
uint32_t millis() { return now; }
uint32_t esp_random() { return 123; }
bool runtimeLiveLookAvailable() { return ready; }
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
    assert(rgb[i * 3] == 1 && rgb[i * 3 + 1] == 2 && rgb[i * 3 + 2] == 3);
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
                    {"X-Lightweaver-Boot-Id", "boot"}};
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

int main() {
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
  refused([](JsonDocument&) { server.headers["Origin"] = "other"; });
  refused([](JsonDocument&) { server.host = "other"; });
  auto legacy = lease();
  for (const char* key : {"start", "sequence", "lwPhysical", "rgbBase64", "screen", "windowId"})
    legacy.remove(key);
  send(legacy);
  assert(server.status == 200 && !writes && !stops && g_streamLeaseActive);
  assert(server.reply["nextSequence"] == 1 && server.reply["acceptedSequence"].isNull());
}
