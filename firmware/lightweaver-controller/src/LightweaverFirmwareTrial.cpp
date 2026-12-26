#include "LightweaverFirmwareTrial.h"

#if defined(ARDUINO_ARCH_ESP32)
#include <Arduino.h>
#include <Preferences.h>

#include "LightweaverFirmwareBootHealth.h"

#ifndef LW_BUILD_ID
#define LW_BUILD_ID "dev"
#endif

namespace {
constexpr const char* kTrialNamespace = "lwtrial";
constexpr const char* kTrialKey = "trial";
lightweaver::FirmwareTrialRecord g_trial = {};
bool g_wifiSeen = false;

bool saveTrial() {
  Preferences prefs;
  if (!prefs.begin(kTrialNamespace, false)) return false;
  const bool saved = prefs.putBytes(kTrialKey, &g_trial, sizeof(g_trial)) == sizeof(g_trial);
  prefs.end();
  return saved;
}

void loadTrial() {
  lightweaver::firmwareTrialClear(g_trial);
  Preferences prefs;
  if (!prefs.begin(kTrialNamespace, true)) return;  // never written yet
  lightweaver::FirmwareTrialRecord stored = {};
  if (prefs.getBytesLength(kTrialKey) == sizeof(stored) &&
      prefs.getBytes(kTrialKey, &stored, sizeof(stored)) == sizeof(stored) &&
      lightweaver::firmwareTrialReadable(stored)) g_trial = stored;
  prefs.end();
}

// Returns only when the old version could not be started, and then the new one
// keeps running: a card that crashes now and then beats one that never starts.
void goBack(const char* reason) {
  const lightweaver::FirmwareTrialRecord before = g_trial;
  lightweaver::firmwareTrialNoteFailure(g_trial, reason);
  saveTrial();
  returnLightweaverToPreviousFirmware(reason);
  g_trial = before;
  g_trial.active = 0;
  saveTrial();
}
}  // namespace

bool armLightweaverFirmwareTrial(const char* buildId, bool needsWifi) {
  loadTrial();
  lightweaver::firmwareTrialArm(g_trial, buildId, needsWifi);
  return saveTrial();
}

void cancelLightweaverFirmwareTrial() {
  if (!g_trial.active) return;
  g_trial.active = 0;
  g_trial.needsWifi = 0;
  saveTrial();
}

void beginLightweaverFirmwareTrial(bool crashLoop) {
  loadTrial();
  switch (lightweaver::firmwareTrialAtBoot(g_trial, LW_BUILD_ID, crashLoop)) {
    case lightweaver::FirmwareTrialBoot::CameBack:
      lightweaver::firmwareTrialNoteFailure(g_trial, "did-not-start-well");
      saveTrial();
      break;
    case lightweaver::FirmwareTrialBoot::CrashLoop:
      goBack("crash-loop-after-update");
      break;
    default:
      break;
  }
}

void handleLightweaverFirmwareTrial(uint32_t nowMs, bool wifiJoined) {
  if (!g_trial.active || lightweaverFirmwareBootProbationActive()) return;
  // An update that is being committed has armed the next version already.
  if (strcmp(g_trial.build, LW_BUILD_ID) != 0) return;
  if (wifiJoined) g_wifiSeen = true;
  switch (lightweaver::firmwareTrialStep(g_trial, nowMs, g_wifiSeen)) {
    case lightweaver::FirmwareTrialStep::NoWifi:
      goBack("no-wifi-after-update");
      break;
    case lightweaver::FirmwareTrialStep::Passed:
      cancelLightweaverFirmwareTrial();
      break;
    default:
      break;
  }
}

bool lightweaverFirmwareTrialActive() { return g_trial.active != 0; }
bool lightweaverFirmwareTrialRefuses(const char* buildId) {
  return lightweaver::firmwareTrialRefuses(g_trial, buildId);
}
const lightweaver::FirmwareTrialRecord& lightweaverFirmwareTrialRecord() { return g_trial; }
#else
bool armLightweaverFirmwareTrial(const char*, bool) { return true; }
void cancelLightweaverFirmwareTrial() {}
void beginLightweaverFirmwareTrial(bool) {}
void handleLightweaverFirmwareTrial(uint32_t, bool) {}
bool lightweaverFirmwareTrialActive() { return false; }
bool lightweaverFirmwareTrialRefuses(const char*) { return false; }
const lightweaver::FirmwareTrialRecord& lightweaverFirmwareTrialRecord() {
  static lightweaver::FirmwareTrialRecord record = {};
  return record;
}
#endif
