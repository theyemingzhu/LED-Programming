#include "LightweaverCrashNote.h"
#include "LightweaverHttpFrameStream.h"

#if defined(ARDUINO_ARCH_ESP32)
#include <ArduinoJson.h>
#include <WebServer.h>
#include <esp_system.h>
#include <mbedtls/base64.h>
#include <utility>

#include "LightweaverOwnerCapability.h"
#include "LightweaverController.h"
#include "LightweaverFirmwareUpdate.h"
#include "LightweaverFirmwareBootHealth.h"
#include "LightweaverProjectRepository.h"
#include "LightweaverRuntimeApi.h"
#include "LightweaverWeb.h"
#include "LightweaverCardStudio.h"
#include "LightweaverFrameSource.h"
#include "LightweaverFrameSourcePolicy.h"
#include "LightweaverClientPolicy.h"

namespace {
WebServer* g_streamServer = nullptr;
uint8_t g_streamBody[LW_HTTP_STREAM_MAX_BODY_BYTES + 1] = {};
// Lease and frame requests run on the same server task. Decode into one
// shared scratch buffer, never into the live canvas or the task stack.
uint8_t g_streamRgb[LW_HTTP_STREAM_MAX_RGB_BASE64_PIXELS * 3];
size_t g_streamBodyLength = 0;
size_t g_streamExpectedLength = 0;
bool g_streamBodyReady = false;
bool g_streamBodyRejected = false;
bool g_streamLeaseActive = false;
LightweaverHttpStreamBinding g_streamBinding;
String g_streamLeaseId;
String g_streamWindowId;
String g_streamScreen;
uint32_t g_streamExpiresAtMs = 0;
uint32_t g_streamNextSequence = 1;

void sendStreamCors() {
  lightweaverCrashNoteActivity(g_streamServer->uri().c_str());
  const String origin = g_streamServer->header("Origin");
  if (corsOriginAllowed(origin) || clientStreamOriginAllowed(origin.c_str())) {
    g_streamServer->sendHeader("Access-Control-Allow-Origin", origin);
    g_streamServer->sendHeader("Vary", "Origin");
    g_streamServer->sendHeader("Access-Control-Allow-Headers", "Content-Type,X-Lightweaver-Card-Id,X-Lightweaver-Boot-Id,X-Lightweaver-Owner-Session,X-Lightweaver-Operation-Generation,X-Lightweaver-Expected-Head,X-Lightweaver-Capability,X-Lightweaver-Controller,X-Lightweaver-Controller-Generation");
    g_streamServer->sendHeader("Access-Control-Allow-Methods", "POST,OPTIONS");
    g_streamServer->sendHeader("Access-Control-Allow-Private-Network", "true");
  }
  g_streamServer->sendHeader("Cache-Control", "no-store");
}

void streamError(int status, const String& error) {
  JsonDocument doc; doc["ok"] = false; doc["error"] = error;
  String body; serializeJson(doc, body);
  g_streamServer->send(status, "application/json", body);
}

bool parseStreamBody(JsonDocument& doc) {
  if (!g_streamBodyReady || g_streamBodyRejected) {
    streamError(400, "stream request body unavailable"); return false;
  }
  DeserializationError error = deserializeJson(doc, g_streamBody, g_streamBodyLength);
  g_streamBodyReady = false; g_streamBodyLength = 0;
  if (error || !doc.is<JsonObject>()) { streamError(400, "stream request is not valid JSON"); return false; }
  return true;
}

LightweaverHttpStreamBinding streamBinding(JsonVariantConst source) {
  LightweaverHttpStreamBinding binding;
  binding.cardId = source["cardId"] | "";
  binding.bootId = source["bootId"] | "";
  binding.ownerSessionId = source["ownerSessionId"] | "";
  binding.operationGeneration = source["operationGeneration"] | 0U;
  binding.host = source["host"] | "";
  binding.origin = g_streamServer->header("Origin");
  binding.networkIdentity = runtimeNetworkIdentity();
  return binding;
}

bool sameStreamBinding(const LightweaverHttpStreamBinding& left,
                       const LightweaverHttpStreamBinding& right) {
  return left.cardId == right.cardId && left.bootId == right.bootId &&
      left.ownerSessionId == right.ownerSessionId &&
      left.operationGeneration == right.operationGeneration &&
      left.host == right.host && left.origin == right.origin &&
      left.networkIdentity == right.networkIdentity;
}

// windowId / screen are optional; a value that is not 1..40 printable ASCII
// bytes reads as absent so an older or odd client keeps streaming.
String optionalLabel(JsonVariantConst value) {
  const char* text = value.is<const char*>() ? value.as<const char*>() : nullptr;
  return streamLabelValid(text) ? String(text) : String();
}

String makeLeaseId() {
  char value[33] = {};
  snprintf(value, sizeof(value), "%08lx%08lx%08lx%08lx",
      static_cast<unsigned long>(esp_random()), static_cast<unsigned long>(esp_random()),
      static_cast<unsigned long>(esp_random()), static_cast<unsigned long>(esp_random()));
  return String(value);
}

bool validateLease(JsonVariantConst source, String& error) {
  if (!g_streamLeaseActive) { error = "stream lease is missing"; return false; }
  if (static_cast<int32_t>(millis() - g_streamExpiresAtMs) > 0) {
    stopLightweaverHttpFrameStream(); error = "stream lease expired"; return false;
  }
  // A wrong lease id or a binding that differs from the active lease is a stale
  // window or another tab, not the owner going away. Refuse it and leave the
  // running stream alone; a lease that really lapsed is stopped above.
  const LightweaverHttpStreamBinding request = streamBinding(source);
  if (!constantTimeTokenEqual(g_streamLeaseId, String(source["leaseId"] | "")) ||
      !sameStreamBinding(g_streamBinding, request) ||
      request.cardId != runtimeCardId() || request.bootId != runtimeBootId() ||
      request.host != g_streamServer->hostHeader()) {
    error = "stream lease binding changed"; return false;
  }
  return true;
}

// A complete, physical-order first picture can travel with a fresh lease.
// This has no takeover or re-lease semantics. An unanswered first request
// must never replace an existing stream, even one from the very same tab.
void handleLeaseFrame(JsonObjectConst doc, LightweaverHttpStreamBinding& requested,
                      const LightweaverOwnerBinding& owner) {
  if (g_streamLeaseActive || runtimeFrameSource() != LW_SRC_INTERNAL ||
      !runtimeLiveLookAvailable() || lightweaverFirmwareBootProbationActive()) {
    streamError(409, "first frame requires an idle card"); return;
  }
  // Require all 13 fields and no extension fields. In particular a chunk,
  // segment, implicit sequence, mixed encoding or lease id cannot get here.
  if (doc.size() != 13 || !doc["operationGeneration"].is<uint32_t>() ||
      !requested.operationGeneration || !doc["sequence"].is<uint32_t>() ||
      doc["sequence"] != 1 || !doc["start"].is<uint32_t>() || doc["start"] != 0 ||
      !doc["lwPhysical"].is<uint32_t>() || doc["lwPhysical"] != 1) {
    streamError(400, "invalid first frame envelope"); return;
  }
  for (const char* key : {"cardId", "bootId", "ownerSessionId", "host", "expectedHead",
                          "capability", "windowId", "screen", "rgbBase64"}) {
    const JsonString text = doc[key].as<JsonString>();
    if (!text.c_str() || text.size() != strlen(text.c_str())) {
      streamError(400, "invalid first frame text"); return;
    }
  }
  String window = optionalLabel(doc["windowId"]);
  String screen = optionalLabel(doc["screen"]);
  const String controller = g_streamServer->header("X-Lightweaver-Controller");
  if (!window.length() || !screen.length() || !controller.length() ||
      strstr(window.c_str(), controller.c_str()) || strstr(screen.c_str(), controller.c_str())) {
    streamError(400, "first frame requires a window and screen"); return;
  }
  if (requested.cardId != runtimeCardId() || requested.bootId != runtimeBootId() ||
      requested.cardId != g_streamServer->header("X-Lightweaver-Card-Id") ||
      requested.bootId != g_streamServer->header("X-Lightweaver-Boot-Id") ||
      requested.host != g_streamServer->hostHeader() ||
      requested.networkIdentity != owner.networkIdentity ||
      !lightweaverProjectRepository().available() || lightweaverProjectRepository().stagingActive() ||
      owner.expectedProjectHead.length() != doc["expectedHead"].as<JsonString>().size() ||
      owner.expectedProjectHead != lightweaverProjectRepository().currentHead()) {
    streamError(409, "first frame target changed"); return;
  }
  const size_t pixels = runtimeFrameReadbackPixelTotal();
  const JsonString encoded = doc["rgbBase64"].as<JsonString>();
  size_t decoded = 0;
  if (!pixels || pixels > LW_HTTP_STREAM_MAX_RGB_BASE64_PIXELS ||
      encoded.size() != pixels * 4 ||
      mbedtls_base64_decode(g_streamRgb, sizeof(g_streamRgb), &decoded,
          reinterpret_cast<const unsigned char*>(encoded.c_str()), encoded.size()) != 0 ||
      decoded != pixels * 3) {
    streamError(400, "first frame must cover the complete canvas"); return;
  }
  // Allocate the receipt and all lease strings before claiming the pixels.
  // After the final owner and source checks, only moves and scalar assignments
  // remain. No stop, fallback, or second draw on a failed or lost response.
  String leaseId = makeLeaseId();
  JsonDocument response;
  response["ok"] = true;
  response["cardId"] = requested.cardId;
  response["bootId"] = requested.bootId;
  response["leaseId"] = leaseId;
  response["maxRgbBase64Pixels"] = LW_HTTP_STREAM_MAX_RGB_BASE64_PIXELS;
  response["solidFrameVersion"] = 1;
  response["acceptedPixels"] = pixels;
  response["acceptedSequence"] = 1;
  response["nextSequence"] = 2;
  response["expiresInMs"] = LW_HTTP_STREAM_LEASE_TTL_MS;
  String body;
  const size_t receiptBytes = measureJson(response);
  if (leaseId.length() != 32 || response.overflowed() ||
      serializeJson(response, body) != receiptBytes || body.length() != receiptBytes) {
    streamError(503, "first frame reply unavailable"); return;
  }
  if (!controllerProofCurrent(*g_streamServer) ||
      lightweaverOwnerCapability().validate(String(doc["capability"].as<const char*>()),
                                            owner, millis()) != LightweaverOwnerValidation::Accepted) {
    streamError(403, "owner capability rejected for stream lease"); return;
  }
  if (g_streamLeaseActive || runtimeFrameSource() != LW_SRC_INTERNAL ||
      !runtimeWriteHttpFrame(0, g_streamRgb, pixels, true)) {
    streamError(409, "first frame source busy"); return;
  }
  g_streamBinding = std::move(requested);
  g_streamWindowId = std::move(window);
  g_streamScreen = std::move(screen);
  g_streamLeaseId = std::move(leaseId);
  g_streamNextSequence = 2;
  g_streamExpiresAtMs = millis() + LW_HTTP_STREAM_LEASE_TTL_MS;
  g_streamLeaseActive = true;
  g_streamServer->send(200, "application/json", body);
}

void handleLease() {
  sendStreamCors(); JsonDocument doc; if (!parseStreamBody(doc)) return;
  if (lightweaverFirmwareUpdateActive()) {
    streamError(409, "firmware update owns the card mutation lease"); return;
  }
  if (!lightweaverCardStudioMutationsEnabled()) {
    streamError(503, lightweaverCardStudioValidationError()); return;
  }
  LightweaverHttpStreamBinding requested = streamBinding(doc.as<JsonVariantConst>());
  LightweaverOwnerBinding owner;
  owner.cardId = requested.cardId; owner.bootId = requested.bootId;
  owner.allowedOrigin = requested.origin; owner.host = requested.host;
  owner.networkIdentity = runtimeNetworkIdentity(); owner.ownerSessionId = requested.ownerSessionId;
  owner.operationGeneration = requested.operationGeneration;
  owner.expectedProjectHead = doc["expectedHead"] | "";
  const JsonObjectConst request = doc.as<JsonObjectConst>();
  if (!request["solidRgb"].isUnbound() || !request["pixelCount"].isUnbound()) {
    streamError(400, "a fill requires an existing physical stream"); return;
  }
  if (!request["rgbBase64"].isUnbound() || !request["sequence"].isUnbound() ||
      !request["start"].isUnbound() || !request["lwPhysical"].isUnbound()) {
    handleLeaseFrame(request, requested, owner);
    return;
  }
  LightweaverOwnerValidation authority = lightweaverOwnerCapability().validate(
      String(doc["capability"] | ""), owner, millis());
  if (authority != LightweaverOwnerValidation::Accepted ||
      requested.cardId != runtimeCardId() || requested.bootId != runtimeBootId() ||
      requested.host != g_streamServer->hostHeader()) {
    // A refused request never stops the stream that is driving now.
    streamError(403, "owner capability rejected for stream lease"); return;
  }
  // The same Studio session asking again (a lost reply, a sequence it lost
  // track of) takes a fresh lease without handing the canvas back: the last
  // frame stays on the lights instead of flashing the card's own look.
  if (g_streamLeaseActive && !sameStreamBinding(g_streamBinding, requested)) stopLightweaverHttpFrameStream();
  g_streamBinding = requested;
  g_streamWindowId = optionalLabel(doc["windowId"]);
  g_streamScreen = optionalLabel(doc["screen"]);
  // Old clients supply arbitrary labels. A controller credential must never
  // become part of the card's public streaming status, even by mistake.
  const String controller = g_streamServer->header("X-Lightweaver-Controller");
  if (controller.length()) {
    if (strstr(g_streamWindowId.c_str(), controller.c_str())) g_streamWindowId = String();
    if (strstr(g_streamScreen.c_str(), controller.c_str())) g_streamScreen = String();
  }
  g_streamLeaseId = makeLeaseId();
  g_streamExpiresAtMs = millis() + LW_HTTP_STREAM_LEASE_TTL_MS;
  g_streamNextSequence = 1;
  g_streamLeaseActive = true;
  JsonDocument response; response["ok"] = true; response["leaseId"] = g_streamLeaseId;
  response["maxRgbBase64Pixels"] = LW_HTTP_STREAM_MAX_RGB_BASE64_PIXELS;
  response["solidFrameVersion"] = 1;
  response["expiresInMs"] = LW_HTTP_STREAM_LEASE_TTL_MS; response["nextSequence"] = g_streamNextSequence;
  String body; serializeJson(response, body); g_streamServer->send(200, "application/json", body);
}

bool parsePixel(const char* value, uint8_t* rgb) {
  if (!value || strlen(value) != 6) return false;
  for (uint8_t byte = 0; byte < 3; byte++) {
    uint8_t parsed = 0;
    for (uint8_t nibble = 0; nibble < 2; nibble++) {
      const char c = value[byte * 2 + nibble];
      uint8_t digit = c >= '0' && c <= '9' ? c - '0'
          : c >= 'a' && c <= 'f' ? c - 'a' + 10
          : c >= 'A' && c <= 'F' ? c - 'A' + 10 : 255;
      if (digit == 255) return false;
      parsed = static_cast<uint8_t>((parsed << 4) | digit);
    }
    rgb[byte] = parsed;
  }
  return true;
}

// One exact physical picture only. Studio checked that every calibrated
// triplet is identical. Expand into the same bounded RGB scratch as a normal
// frame; no look, playback settings, frame timing or local animation changes.
bool prepareSolidFrame(JsonObjectConst doc, uint32_t sequence, size_t& pixels, String& receipt) {
  if (doc.size() != 13 || !doc["operationGeneration"].is<uint32_t>() ||
      !doc["sequence"].is<uint32_t>() || sequence < 2 || sequence == UINT32_MAX ||
      !doc["start"].is<uint32_t>() || doc["start"] != 0 ||
      !doc["lwPhysical"].is<uint32_t>() || doc["lwPhysical"] != 1 ||
      !doc["pixelCount"].is<uint32_t>()) {
    streamError(400, "invalid solid frame envelope"); return false;
  }
  for (const char* key : {"cardId", "bootId", "ownerSessionId", "host", "capability",
                          "expectedHead", "leaseId", "solidRgb"}) {
    const JsonString text = doc[key].as<JsonString>();
    if (!text.c_str() || text.size() != strlen(text.c_str())) {
      streamError(400, "invalid solid frame text"); return false;
    }
  }
  pixels = doc["pixelCount"].as<uint32_t>();
  const char* hex = doc["solidRgb"].as<const char*>();
  uint8_t color[3];
  if (!pixels || pixels > LW_HTTP_STREAM_MAX_RGB_BASE64_PIXELS ||
      pixels != runtimeFrameReadbackPixelTotal() || !parsePixel(hex, color) ||
      strpbrk(hex, "abcdef")) {
    streamError(400, "expected one RRGGBB value for the entire canvas"); return false;
  }
  if (!streamLabelValid(g_streamWindowId.c_str()) || !streamLabelValid(g_streamScreen.c_str()) ||
      g_streamBinding.cardId != g_streamServer->header("X-Lightweaver-Card-Id") ||
      g_streamBinding.bootId != g_streamServer->header("X-Lightweaver-Boot-Id") ||
      runtimeFrameSource() != LW_SRC_HTTP_PHYSICAL || !runtimeCanContinueStudioFrame() ||
      !lightweaverCardStudioMutationsEnabled() || lightweaverFirmwareBootProbationActive() ||
      lightweaverFirmwareUpdateActive() || !lightweaverProjectRepository().available() ||
      lightweaverProjectRepository().stagingActive() ||
      lightweaverProjectRepository().currentHead() != doc["expectedHead"].as<const char*>()) {
    streamError(409, "physical stream or target changed"); return false;
  }
  LightweaverOwnerBinding owner;
  owner.cardId = g_streamBinding.cardId;
  owner.bootId = g_streamBinding.bootId;
  owner.ownerSessionId = g_streamBinding.ownerSessionId;
  owner.operationGeneration = g_streamBinding.operationGeneration;
  owner.host = g_streamBinding.host;
  owner.allowedOrigin = g_streamBinding.origin;
  owner.networkIdentity = g_streamBinding.networkIdentity;
  owner.expectedProjectHead = doc["expectedHead"].as<const char*>();
  JsonDocument response;
  response["ok"] = true;
  response["cardId"] = owner.cardId;
  response["bootId"] = owner.bootId;
  response["leaseId"] = g_streamLeaseId;
  response["solidFrame"] = true;
  response["acceptedSequence"] = sequence;
  response["nextSequence"] = sequence + 1;
  response["acceptedPixels"] = pixels;
  response["expiresInMs"] = LW_HTTP_STREAM_LEASE_TTL_MS;
  const size_t bytes = measureJson(response);
  if (response.overflowed() || serializeJson(response, receipt) != bytes || receipt.length() != bytes) {
    streamError(503, "solid frame reply unavailable"); return false;
  }
  const uint32_t now = millis();
  if (!controllerProofCurrent(*g_streamServer) ||
      static_cast<int32_t>(now - g_streamExpiresAtMs) > 0 ||
      lightweaverOwnerCapability().validate(String(doc["capability"].as<const char*>()),
                                             owner, now) != LightweaverOwnerValidation::Accepted) {
    streamError(403, "owner capability rejected for solid frame"); return false;
  }
  for (size_t pixel = 0; pixel < pixels; ++pixel) memcpy(g_streamRgb + pixel * 3, color, 3);
  return true;
}

void handleFrame() {
  sendStreamCors(); JsonDocument doc; if (!parseStreamBody(doc)) return;
  String validationError;
  if (!validateLease(doc.as<JsonVariantConst>(), validationError)) { streamError(409, validationError); return; }
  const uint32_t sequence = doc["sequence"] | 0U;
  if (sequence != g_streamNextSequence) { streamError(409, "sequence is not nextSequence"); return; }
  // One server processes these requests synchronously. Keep its decode
  // space off the loop stack and write the canvas only after a full decode.
  auto& rgb = g_streamRgb;
  size_t index = 0;
  const bool solid = !doc["solidRgb"].isUnbound() || !doc["pixelCount"].isUnbound();
  String receipt;
  if (solid) {
    if (!prepareSolidFrame(doc.as<JsonObjectConst>(), sequence, index, receipt)) return;
  } else if (!doc["rgbBase64"].isNull()) {
    if (!doc["pixels"].isNull() || !doc["rgbBase64"].is<const char*>()) {
      streamError(400, "provide one RGB frame format"); return;
    }
    const JsonString encoded = doc["rgbBase64"].as<JsonString>();
    if (!encoded.size() || encoded.size() > LW_HTTP_STREAM_MAX_RGB_BASE64_PIXELS * 4) {
      streamError(413, "frame chunk is empty or too large"); return;
    }
    size_t decoded = 0;
    if (encoded.size() % 4 != 0 ||
        mbedtls_base64_decode(rgb, sizeof(rgb), &decoded,
            reinterpret_cast<const unsigned char*>(encoded.c_str()), encoded.size()) != 0 ||
        decoded != encoded.size() / 4 * 3) {
      streamError(400, "frame must contain complete RGB triples"); return;
    }
    index = decoded / 3;
  } else {
    JsonArrayConst pixels = doc["pixels"].as<JsonArrayConst>();
    if (pixels.isNull() || !pixels.size() || pixels.size() > LW_HTTP_STREAM_MAX_PIXELS_PER_CHUNK) {
      streamError(413, "frame chunk is empty or too large"); return;
    }
    for (JsonVariantConst pixel : pixels) {
      if (!pixel.is<const char*>() || !parsePixel(pixel.as<const char*>(), rgb + index * 3)) {
        streamError(400, "frame pixel must be RRGGBB"); return;
      }
      index++;
    }
  }
  const uint32_t start = doc["start"] | 0U;
  if (start > UINT16_MAX || !runtimeWriteHttpFrame(static_cast<uint16_t>(start), rgb, index,
      doc["lwPhysical"].as<int>() == 1)) {
    streamError(409, "frame source busy or frame range invalid"); return;
  }
  g_streamNextSequence++;
  if (g_streamNextSequence == 0) { stopLightweaverHttpFrameStream(); streamError(409, "stream sequence exhausted"); return; }
  g_streamExpiresAtMs = millis() + LW_HTTP_STREAM_LEASE_TTL_MS;
  if (solid) {
    g_streamServer->send(200, "application/json", receipt);
    return;
  }
  JsonDocument response; response["ok"] = true; response["acceptedSequence"] = sequence;
  response["nextSequence"] = g_streamNextSequence; response["expiresInMs"] = LW_HTTP_STREAM_LEASE_TTL_MS;
  String body; serializeJson(response, body); g_streamServer->send(200, "application/json", body);
}

void handleStop() {
  sendStreamCors(); JsonDocument doc; if (!parseStreamBody(doc)) return;
  String validationError;
  if (!validateLease(doc.as<JsonVariantConst>(), validationError)) { streamError(409, validationError); return; }
  stopLightweaverHttpFrameStream();
  g_streamServer->send(200, "application/json", "{\"ok\":true,\"stopped\":true}");
}

void handleStreamMutation(const String& uri) {
  if (uri == "/api/stream/lease") handleLease();
  else if (uri == "/api/stream/frame") handleFrame();
  else handleStop();
}

void handleStreamRaw(HTTPRaw& raw) {
  if (raw.status == RAW_START) {
    g_streamBodyLength = 0; g_streamBodyReady = false; g_streamBodyRejected = false;
    g_streamExpectedLength = g_streamServer->clientContentLength();
    if (g_streamExpectedLength == 0 || g_streamExpectedLength > LW_HTTP_STREAM_MAX_BODY_BYTES) {
      g_streamBodyRejected = true; sendStreamCors(); streamError(g_streamExpectedLength ? 413 : 411, "stream request size rejected"); g_streamServer->client().stop();
    }
  } else if (raw.status == RAW_WRITE && !g_streamBodyRejected) {
    if (g_streamBodyLength + raw.currentSize > g_streamExpectedLength || g_streamBodyLength + raw.currentSize > LW_HTTP_STREAM_MAX_BODY_BYTES) {
      // Anyone can send an oversize body; it must not end the owner's stream.
      g_streamBodyRejected = true; g_streamServer->client().stop();
    } else { memcpy(g_streamBody + g_streamBodyLength, raw.buf, raw.currentSize); g_streamBodyLength += raw.currentSize; }
  } else if (raw.status == RAW_END && !g_streamBodyRejected) {
    if (g_streamBodyLength != g_streamExpectedLength) { g_streamBodyRejected = true; }
    else { g_streamBody[g_streamBodyLength] = 0; g_streamBodyReady = true; }
  } else if (raw.status == RAW_ABORTED) {
    g_streamBodyLength = 0; g_streamBodyReady = false; g_streamBodyRejected = false;
    // An aborted request proves nothing about the owner: anyone can send and
    // abort one. The 6 s lease TTL already lets go of an owner that left.
  }
}

class BoundedHttpFrameStreamHandler final : public RequestHandler {
 public:
  bool canHandle(HTTPMethod method, String uri) override { return method == HTTP_POST &&
      (uri == "/api/stream/lease" || uri == "/api/stream/frame" || uri == "/api/stream/stop"); }
  bool canUpload(String) override { return false; }
  bool canRaw(String uri) override { return canHandle(HTTP_POST, uri); }
  bool handle(WebServer&, HTTPMethod method, String uri) override { if (!canHandle(method, uri)) return false; handleStreamMutation(uri); return true; }
  void raw(WebServer&, String uri, HTTPRaw& rawBody) override { if (canRaw(uri)) handleStreamRaw(rawBody); }
};

void handleStreamOptions() { sendStreamCors(); g_streamServer->send(204, "text/plain", ""); }
}

void registerLightweaverHttpFrameStream(WebServer& server) {
  g_streamServer = &server;
  for (const char* route : {"/api/stream/lease", "/api/stream/frame", "/api/stream/stop"})
    server.on(route, HTTP_OPTIONS, handleStreamOptions);
  server.addHandler(new BoundedHttpFrameStreamHandler());
}

void stopLightweaverHttpFrameStream() {
  const bool hadLease = g_streamLeaseActive;
  g_streamLeaseActive = false;
  g_streamBinding = LightweaverHttpStreamBinding{};
  g_streamLeaseId = String();
  g_streamExpiresAtMs = 0;
  g_streamNextSequence = 1;
  g_streamWindowId = String();
  g_streamScreen = String();
  // Hand the canvas back only if an HTTP source still holds it. When the
  // websocket Studio source took over from this lease, a lapsing lease must
  // not knock it out.
  if (hadLease) {
    const FrameSource active = frameSourceActive();
    if (active == FRAME_HTTP || active == FRAME_HTTP_PHYSICAL) runtimeCancelStream();
  }
}

void handleLightweaverHttpFrameStream() {
  if (g_streamLeaseActive && static_cast<int32_t>(millis() - g_streamExpiresAtMs) > 0) {
    stopLightweaverHttpFrameStream();
    return;
  }
  // While the lease holds, the Live stream keeps the canvas even through a gap
  // longer than the frame-source watchdog: the lease, not the 2 s watchdog,
  // decides when Live has ended. A local look tap still cancels at once,
  // because it moves the source off HTTP and this only refreshes an HTTP owner.
  if (g_streamLeaseActive) {
    const FrameSource active = frameSourceActive();
    if (active == FRAME_HTTP || active == FRAME_HTTP_PHYSICAL) frameSourceMarkExternal(active);
  }
}

bool lightweaverHttpFrameStreamActive() { return g_streamLeaseActive; }
bool lightweaverHttpFrameStreamMatches(const LightweaverOwnerBinding& owner) {
  return g_streamLeaseActive && static_cast<int32_t>(millis() - g_streamExpiresAtMs) <= 0 &&
         g_streamBinding.cardId == owner.cardId && g_streamBinding.bootId == owner.bootId &&
         g_streamBinding.ownerSessionId == owner.ownerSessionId &&
         g_streamBinding.operationGeneration == owner.operationGeneration &&
         g_streamBinding.origin == owner.allowedOrigin && g_streamBinding.host == owner.host &&
         g_streamBinding.networkIdentity == owner.networkIdentity;
}
const String& lightweaverHttpStreamWindow() { return g_streamWindowId; }
const String& lightweaverHttpStreamScreen() { return g_streamScreen; }
#else
void registerLightweaverHttpFrameStream(WebServer&) {}
void handleLightweaverHttpFrameStream() {}
bool lightweaverHttpFrameStreamActive() { return false; }
bool lightweaverHttpFrameStreamMatches(const LightweaverOwnerBinding&) { return false; }
void stopLightweaverHttpFrameStream() {}
const String& lightweaverHttpStreamWindow() { static const String empty; return empty; }
const String& lightweaverHttpStreamScreen() { static const String empty; return empty; }
#endif
