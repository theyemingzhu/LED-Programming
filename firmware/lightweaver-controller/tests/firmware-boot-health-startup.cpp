// Run the actual ESP32 adapter against a model of the OTA state kept by IDF.
// The core's weak default lives in a separate translation unit, as on the card.
#include <cassert>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <string>

using String = std::string;
#include "../src/LightweaverFirmwareUpdate.h"
#include "../src/LightweaverFirmwareBootHealth.h"

constexpr int ESP_OK = 0;
struct esp_partition_t {};
enum esp_ota_img_states_t {
  ESP_OTA_IMG_PENDING_VERIFY = 1, ESP_OTA_IMG_VALID = 2, ESP_OTA_IMG_UNDEFINED = -1
};

static esp_partition_t running, rejected;
static esp_ota_img_states_t state;
static bool markFails, lastInvalid;
static uint32_t nowMs;
static unsigned validCalls, rollbackCalls, restarts;
static FirmwareUpdateStatus report;

static uint32_t millis() { return nowMs; }
static void delay(uint32_t ms) { nowMs += ms; }
static const esp_partition_t* esp_ota_get_running_partition() { return &running; }
static const esp_partition_t* esp_ota_get_last_invalid_partition() {
  return lastInvalid ? &rejected : nullptr;
}
static int esp_ota_get_state_partition(const esp_partition_t* part, esp_ota_img_states_t* out) {
  assert(part == &running);
  *out = state;
  return ESP_OK;
}
static int esp_ota_mark_app_valid_cancel_rollback() {
  assert(state == ESP_OTA_IMG_PENDING_VERIFY);
  ++validCalls;
  if (markFails) return -1;
  state = ESP_OTA_IMG_VALID;
  return ESP_OK;
}
static void esp_ota_mark_app_invalid_rollback_and_reboot() { ++rollbackCalls; }
static struct RestartCounter { void restart() { ++restarts; } } ESP;

void lightweaverFirmwareUpdateSetBootEvidence(FirmwareUpdatePhase phase,
    const String& reason, const String& correlation, const String& version,
    const String& build, uint32_t number) {
  report.phase = phase;
  report.rollbackReason = reason;
  report.rebootCorrelation = correlation;
  report.restoredFirmwareVersion = version;
  report.restoredBuildId = build;
  report.restoredBuildNumber = number;
}

// Restart switches the running build while retaining only the RTC handoff.
static const char oldBuild[] = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
static const char nextBuild[] = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
static const char head[] = "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc";
static const char* build;
#define LW_BUILD_ID build
#define LW_BUILD_NUMBER (build == oldBuild ? 100 : 101)
#define LW_FIRMWARE_VERSION (build == oldBuild ? "1.0.0" : "1.0.1")
#define RTC_NOINIT_ATTR
#define ARDUINO_ARCH_ESP32 1
#include "../src/LightweaverFirmwareBootHealth.cpp"

extern "C" bool verifyRollbackLater();

// The offline framework check can also compile the installed initArduino()
// rollback block here. In CI reproduce just its documented weak-hook behavior.
#ifdef LW_TEST_CORE_GATE
#include "actual-core-gate.h"
#else
static void initArduino() {
  if (!verifyRollbackLater() && state == ESP_OTA_IMG_PENDING_VERIFY) {
    esp_ota_mark_app_valid_cancel_rollback();
  }
}
#endif

static bool start(const char* identity, esp_ota_img_states_t slot) {
  build = identity;
  state = slot;
  validCalls = rollbackCalls = restarts = 0;
  markFails = false;
  report = {};
  initArduino();
  assert(validCalls == 0 && "Arduino marked the image valid before Lightweaver setup");
  return beginLightweaverFirmwareBootHealth();
}

static void pending() {
  assert(armLightweaverFirmwareBootHealth(nextBuild, head, "attempt1"));
  assert(start(nextBuild, ESP_OTA_IMG_PENDING_VERIFY));
  assert(lightweaverFirmwareBootProbationActive());
  assert(report.phase == FirmwareUpdatePhase::Probation);
  assert(report.rebootCorrelation == "attempt1");
}

static bool confirm(bool output = true, const char* actualHead = head) {
  return confirmLightweaverFirmwareBootHealth(
      true, true, true, true, true, true, true, true, output, true, actualHead);
}

static void restored(const char* reason, unsigned attempts = 0) {
  assert(validCalls == attempts && rollbackCalls == 1 && restarts == 1);
  assert(report.phase == FirmwareUpdatePhase::RolledBack && report.rollbackReason == reason);
  assert(!start(oldBuild, ESP_OTA_IMG_VALID));
  assert(!lightweaverFirmwareBootProbationActive());
  assert(report.phase == FirmwareUpdatePhase::RolledBack && report.rollbackReason == reason);
  assert(report.rebootCorrelation == "attempt1");
  assert(report.restoredBuildId == oldBuild && report.restoredBuildNumber == 100);
  assert(report.restoredFirmwareVersion == "1.0.0");
  assert(rollbackCalls == 0 && restarts == 0);
}

int main() {
  // A factory/USB selector has no pending OTA health transaction.
  for (auto slot : {ESP_OTA_IMG_UNDEFINED, ESP_OTA_IMG_VALID}) {
    assert(!start(oldBuild, slot));
    assert(report.phase == FirmwareUpdatePhase::Idle);
    assert(!lightweaverFirmwareBootProbationActive());
    assert(!rollbackCalls && !restarts);
  }
  pending();
  assert(confirm());
  assert(validCalls == 1 && rollbackCalls == 0 && state == ESP_OTA_IMG_VALID);
  assert(!lightweaverFirmwareBootProbationActive());
  assert(!start(nextBuild, ESP_OTA_IMG_VALID));
  assert(report.phase == FirmwareUpdatePhase::Valid && report.rebootCorrelation == "attempt1");

  pending();
  assert(!confirm(false));
  restored("output-not-ready");
  // A later USB replacement must not inherit the old rollback receipt.
  assert(!start(nextBuild, ESP_OTA_IMG_VALID));
  assert(report.phase == FirmwareUpdatePhase::Idle);

  pending();
  assert(!confirm(true, "other"));
  restored("project-head-unreadable");

  assert(armLightweaverFirmwareBootHealth(oldBuild, head, "attempt1"));
  assert(start(nextBuild, ESP_OTA_IMG_PENDING_VERIFY));
  assert(!confirm());
  restored("compiled-identity-mismatch");

  pending();
  markFails = true;
  assert(!confirm());
  restored("mark-valid-failed", 1);

  nowMs = UINT32_MAX - 100;
  pending();
  nowMs += lightweaver::kFirmwareBootProbationMs;
  handleLightweaverFirmwareBootHealth();
  assert(!validCalls && !rollbackCalls && !restarts && lightweaverFirmwareBootProbationActive());
  ++nowMs;
  handleLightweaverFirmwareBootHealth();
  restored("probation-deadline-expired");

  // An unconfirmed reset lets the bootloader select the previous image.
  pending();
  lastInvalid = true;
  assert(!start(oldBuild, ESP_OTA_IMG_VALID));
  assert(report.phase == FirmwareUpdatePhase::RolledBack);
  assert(report.rollbackReason == "new-slot-reset-before-health-confirmation");
  assert(report.restoredBuildId == oldBuild && report.rebootCorrelation == "attempt1");
  assert(!rollbackCalls && !restarts);

  // Loss of RTC data cannot make a pending image pass.
  cancelLightweaverFirmwareBootHealthHandoff();
  assert(start(nextBuild, ESP_OTA_IMG_PENDING_VERIFY));
  assert(!confirm());
  assert(!validCalls && rollbackCalls == 1 && restarts == 1);
  assert(report.rollbackReason == "compiled-identity-mismatch");
  puts("Firmware adapter kept the pending slot through setup and enforced local health.");
}
