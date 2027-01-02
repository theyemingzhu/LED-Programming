#include "LightweaverController.h"

#if defined(ARDUINO_ARCH_ESP32)
#include <WebServer.h>
#include "LightweaverCardStudio.h"
#include "LightweaverControllerLease.h"
#include "LightweaverFirmwareBootHealth.h"
#include "LightweaverFrameSource.h"
#include "LightweaverHttpFrameStream.h"
#include "LightweaverMedia.h"
#include "LightweaverOwnerCapability.h"
#include "LightweaverProjectRepository.h"
#include "LightweaverRuntimeApi.h"
#include "LightweaverWeb.h"

namespace {
using lightweaver::ControllerResult;
lightweaver::ControllerLease lease;
ControllerJob staged = ControllerJob::None;
uint32_t lastProgress = 0;

bool stagedJobExpired(uint32_t now) {
  return now - lastProgress >= LW_OWNER_CAPABILITY_TTL_MS;
}

// Multipart uploads and a staged candidate have gaps between requests. A
// crashed client loses the reservation after one permission lifetime without
// accepted progress. Firmware, probation and Wi-Fi use the runtime's own end.
ControllerJob jobAt(uint32_t now) {
  const auto job = runtimeControllerJob();
  if (job != ControllerJob::None) return job;
  if (lightweaverWifiJoinInFlight()) return ControllerJob::Joining;
  if (lightweaverMediaControllerBusy(now)) return ControllerJob::Media;
  if (staged == ControllerJob::None || !stagedJobExpired(now)) return staged;
  // A stale project upload still blocks saves and firmware preflight until
  // its repository transaction ends. Retire only this job's temporary files.
  if (staged == ControllerJob::Project) {
    auto& repo = lightweaverProjectRepository();
    if (repo.stagingActive()) {
      if (!repo.available() || !lightweaverCardStudioMutationsEnabled() ||
          lightweaverFirmwareBootProbationActive()) return staged;
      repo.cleanupAbandonedStaging();
    }
  }
  staged = ControllerJob::None;
  return staged;
}

void retirePreviousController() {
  lightweaverOwnerCapability().revoke();
  stopLightweaverHttpFrameStream();
  const auto active = frameSourceActive();
  if (active == FRAME_STUDIO_PHYSICAL || active == FRAME_WLED_REALTIME) runtimeCancelStream();
}

ControllerJob refresh(uint32_t now) {
  const auto job = jobAt(now);
  if (lease.expire(now, job != ControllerJob::None)) retirePreviousController();
  return job;
}

void describe(JsonDocument& doc, uint32_t now, ControllerJob job) {
  JsonObject info = doc["controller"].to<JsonObject>();
  info["active"] = lease.active();
  info["generation"] = lease.generation();
  info["busy"] = job != ControllerJob::None || lease.reserved();
  info["label"] = lease.label();
  info["screen"] = lease.screen();
  info["source"] = lease.source();
  info["expiresInMs"] = lease.remaining(now);
}

void reply(WebServer& web, ControllerResult result, uint32_t now, ControllerJob job) {
  const bool ok = result == ControllerResult::Accepted;
  JsonDocument doc;
  doc["ok"] = ok;
  doc["cardId"] = runtimeCardId();
  doc["bootId"] = runtimeBootId();
  if (!ok) {
    const char* reason = result == ControllerResult::Busy ? "controller-busy" :
        result == ControllerResult::Held ? "controller-held" :
        result == ControllerResult::Changed ? "controller-changed" :
        result == ControllerResult::BindingChanged ? "binding-changed" : "controller-invalid";
    doc["reason"] = reason;
    doc["error"] = reason;
  }
  describe(doc, now, job);
  String body;
  serializeJson(doc, body);
  web.send(ok ? 200 : result == ControllerResult::Invalid ? 400 : 409, "application/json", body);
}

bool continuation(ControllerJob job, const String& uri) {
  switch (job) {
    case ControllerJob::Firmware:
      return uri == "/api/update/begin" || uri == "/api/update/chunk"
          || uri == "/api/update/commit" || uri == "/api/update/cancel";
    case ControllerJob::Restart: return uri == "/api/reboot";
    case ControllerJob::Joining: return uri == "/api/wifi/handoff-ack";
    case ControllerJob::Wiring: return uri == "/api/wiring/confirm" || uri == "/api/wiring/rollback";
    case ControllerJob::Candidate: return uri == "/api/wiring/activate" || uri == "/api/wiring/rollback";
    case ControllerJob::Project: return uri == "/api/projects/chunk" || uri == "/api/projects/commit";
    case ControllerJob::Media: return uri == "/api/media/begin" || uri == "/api/media/chunk"
        || uri == "/api/media/commit" || uri == "/api/media/abort";
    default: return false;
  }
}

// Arduino's String.toInt accepts prefixes, negatives and overflows. A fence
// must be the exact unsigned decimal value the card advertised.
bool generationHeader(const String& value, uint32_t& result) {
  if (!value.length() || value.length() > 10 || value[0] == '0') return false;
  result = 0;
  for (unsigned i = 0; i < value.length(); ++i) {
    const char c = value[i];
    if (c < '0' || c > '9' || result > (UINT32_MAX - (c - '0')) / 10u) return false;
    result = result * 10u + (c - '0');
  }
  return true;
}

bool exactControllerHeaders(WebServer& web, uint32_t& generation) {
  return generationHeader(web.header("X-Lightweaver-Controller-Generation"), generation)
      && web.header("X-Lightweaver-Card-Id") == runtimeCardId()
      && web.header("X-Lightweaver-Boot-Id") == runtimeBootId();
}
}  // namespace

// A USB cable is not a takeover. A passive browser may already have a
// short-lived layout read capability. Only an actual job, stream or claim
// blocks the radio. These fixed tokens never include owner or network data.
const char* controllerUsbWifiBusyReason() {
  switch (refresh(millis())) {
    case ControllerJob::Firmware: return "firmware-update";
    case ControllerJob::Restart: return "restarting";
    case ControllerJob::Joining: return "wifi-joining";
    case ControllerJob::Wiring: return "wiring-check";
    case ControllerJob::Candidate: return "wiring-candidate";
    case ControllerJob::Project: return "project-upload";
    case ControllerJob::Media: return "media-upload";
    case ControllerJob::None: break;
  }
  if (runtimeWiringDiscoveryActive()) return "discovery";
  if (lease.reserved()) return "controller-busy";
  if (lease.active()) return "controller-held";
  if (lightweaverHttpFrameStreamActive() || frameSourceIsStreaming()) return "live-stream";
  return nullptr;
}

void retireUsbWifiAuthority() {
  lease.fenceIdle();
  lightweaverOwnerCapability().revoke();
}

void noteControllerJob(ControllerJob job, bool complete) {
  if (complete && staged != job) return;
  staged = complete ? ControllerJob::None : job;
  lastProgress = millis();
}

void pollController() {
  const uint32_t now = millis();
  // Legacy uploads have no controller lease. Renewal alone is not progress.
  if ((lease.active() && !lease.remaining(now)) ||
      (staged == ControllerJob::Project && stagedJobExpired(now))) refresh(now);
}

void writeControllerStatus(JsonDocument& doc) {
  const uint32_t now = millis();
  doc["capabilities"]["controllerLease"] = 1;
  describe(doc, now, refresh(now));
}

void changeController(WebServer& web, JsonDocument& doc) {
  const uint32_t now = millis();
  const ControllerJob job = refresh(now);
  const bool hasSource = !doc["source"].isUnbound();
  const JsonString source = doc["source"].as<JsonString>();
  if (!doc["expectedGeneration"].is<uint32_t>() || !doc["expectedProjectHead"].is<const char*>()
      || (hasSource && (!source.c_str() || source.size() != strlen(source.c_str())))
      || (!doc["busy"].isNull() && !doc["busy"].is<bool>())) {
    reply(web, ControllerResult::Invalid, now, job);
    return;
  }
  const bool exact = runtimeCardId() == (doc["cardId"] | "")
      && runtimeBootId() == (doc["bootId"] | "")
      && lightweaverProjectRepository().currentHead() == (doc["expectedProjectHead"] | "");
  const lightweaver::ControllerRequest request{
    doc["action"] | "", doc["controllerId"] | "", doc["expectedGeneration"].as<uint32_t>(),
    doc["label"] | "", doc["screen"] | "",
    static_cast<int8_t>(doc["busy"].isNull() ? -1 : doc["busy"].as<bool>() ? 1 : 0),
    hasSource ? source.c_str() : nullptr
  };
  const uint32_t before = lease.generation();
  const auto result = lease.change(request, now, exact, job != ControllerJob::None);
  if (lease.generation() != before) retirePreviousController();
  reply(web, result, now, job);
}

bool controllerProofCurrent(WebServer& web) {
  const uint32_t now = millis();
  if (web.method() != HTTP_POST || !lease.remaining(now) || jobAt(now) != ControllerJob::None ||
      runtimeWiringDiscoveryActive()) return false;
  uint32_t generation = 0;
  if (!exactControllerHeaders(web, generation)) return false;
  return lease.admit(true, web.header("X-Lightweaver-Controller").c_str(),
                     generation, true, false, false) == ControllerResult::Accepted;
}

bool admitControllerMutation(WebServer& web) {
  if (web.method() != HTTP_POST || web.uri() == "/api/controller" || web.uri() == "/api/media/read") return true;
  const uint32_t now = millis();
  const ControllerJob job = refresh(now);
  const bool fenced = web.hasHeader("X-Lightweaver-Controller") || web.hasHeader("X-Lightweaver-Controller-Generation");
  uint32_t generation = 0;
  const bool exact = fenced && exactControllerHeaders(web, generation);
  const auto result = lease.admit(fenced, web.header("X-Lightweaver-Controller").c_str(),
      generation, exact, job != ControllerJob::None, continuation(job, web.uri()));
  if (result == ControllerResult::Accepted) return true;
  const String origin = web.header("Origin");
  if (corsOriginAllowed(origin) || origin == "https://light.mandalacodes.com") {
    web.sendHeader("Access-Control-Allow-Origin", origin);
    web.sendHeader("Vary", "Origin");
  }
  web.sendHeader("Cache-Control", "no-store");
  reply(web, result, now, job);
  return false;
}

bool admitControllerFrame(JsonVariantConst proof) {
  const auto job = refresh(millis());
  const bool exact = proof["generation"].is<uint32_t>()
      && runtimeCardId() == (proof["cardId"] | "") && runtimeBootId() == (proof["bootId"] | "");
  return lease.admit(!proof.isNull(), proof["controllerId"] | "", proof["generation"] | 0U,
                     exact, job != ControllerJob::None, false) == ControllerResult::Accepted;
}
#endif
