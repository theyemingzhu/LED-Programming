#pragma once

#include <cstddef>
#include <cstdint>
#include <cstring>

// The first half hour of a new card software version.
//
// The start-up check (LightweaverFirmwareBootHealth) decides within seconds
// whether a new version can run at all; until it says yes, any reset at all
// makes the bootloader start the old version again. This file covers what that
// check cannot see: a version that starts well and then falls over, or one that
// can no longer join the Wi-Fi. Both matter for a piece nobody can reach.
//
//   crash loop during the trial        -> back to the old version
//   an unattended install that has not
//   joined the Wi-Fi within 10 minutes -> back to the old version
//   30 minutes of running              -> the trial is over, the version stays
//
// The old version is still in the other slot the whole time: only the next
// update overwrites it. So a new version must not rewrite saved data in a form
// the old one cannot read before its trial is over.
//
// It also remembers a version that came back, by build id, so an unattended
// install does not try the same bad version every night.
//
// Pure data and arithmetic: tests/firmware-trial.cpp runs it on a host.

namespace lightweaver {

static constexpr uint32_t kFirmwareTrialMs = 30UL * 60UL * 1000UL;
static constexpr uint32_t kFirmwareTrialWifiMs = 10UL * 60UL * 1000UL;
static constexpr uint8_t kFirmwareTrialMaxFailures = 2;
static constexpr uint32_t kFirmwareTrialMagic = 0x4C575452U;  // "LWTR"

// Kept in NVS as one blob, so it survives a power cut.
struct FirmwareTrialRecord {
  uint32_t magic;
  uint8_t active;       // the build in `build` was installed and is on trial
  uint8_t needsWifi;    // installed with nobody there: it has to come back online
  uint8_t failures;     // how often `failedBuild` came back
  uint8_t reserved;
  char build[41];
  char failedBuild[41];
  char failedReason[46];
};

inline void firmwareTrialText(char* out, size_t capacity, const char* text) {
  size_t index = 0;
  for (; text && text[index] && index + 1 < capacity; index++) out[index] = text[index];
  for (; index < capacity; index++) out[index] = 0;
}

inline void firmwareTrialClear(FirmwareTrialRecord& record) {
  std::memset(&record, 0, sizeof(record));
  record.magic = kFirmwareTrialMagic;
}

inline bool firmwareTrialReadable(const FirmwareTrialRecord& record) {
  return record.magic == kFirmwareTrialMagic &&
      record.build[sizeof(record.build) - 1] == 0 &&
      record.failedBuild[sizeof(record.failedBuild) - 1] == 0 &&
      record.failedReason[sizeof(record.failedReason) - 1] == 0;
}

// Before the restart into the new version.
inline void firmwareTrialArm(FirmwareTrialRecord& record, const char* build, bool needsWifi) {
  record.active = 1;
  record.needsWifi = needsWifi ? 1 : 0;
  firmwareTrialText(record.build, sizeof(record.build), build);
}

inline void firmwareTrialNoteFailure(FirmwareTrialRecord& record, const char* reason) {
  if (std::strcmp(record.failedBuild, record.build) != 0) record.failures = 0;
  if (record.failures < 255) record.failures++;
  firmwareTrialText(record.failedBuild, sizeof(record.failedBuild), record.build);
  firmwareTrialText(record.failedReason, sizeof(record.failedReason), reason);
  record.active = 0;
  record.needsWifi = 0;
}

enum class FirmwareTrialBoot : uint8_t {
  None,         // nothing on trial
  OnTrial,      // this is the new version, carry on
  CameBack,     // the old version runs: the new one did not hold
  CrashLoop,    // the new version keeps crashing: go back
};

inline FirmwareTrialBoot firmwareTrialAtBoot(const FirmwareTrialRecord& record,
                                             const char* runningBuild, bool crashLoop) {
  if (!firmwareTrialReadable(record) || !record.active) return FirmwareTrialBoot::None;
  if (std::strcmp(record.build, runningBuild ? runningBuild : "") != 0)
    return FirmwareTrialBoot::CameBack;
  return crashLoop ? FirmwareTrialBoot::CrashLoop : FirmwareTrialBoot::OnTrial;
}

enum class FirmwareTrialStep : uint8_t { Wait, Passed, NoWifi };

inline FirmwareTrialStep firmwareTrialStep(const FirmwareTrialRecord& record,
                                           uint32_t uptimeMs, bool wifiJoined) {
  if (record.needsWifi && !wifiJoined && uptimeMs >= kFirmwareTrialWifiMs)
    return FirmwareTrialStep::NoWifi;
  return uptimeMs >= kFirmwareTrialMs ? FirmwareTrialStep::Passed : FirmwareTrialStep::Wait;
}

// An unattended install leaves a version alone that came back twice. A person
// pressing Update is not held back by this.
inline bool firmwareTrialRefuses(const FirmwareTrialRecord& record, const char* build) {
  return firmwareTrialReadable(record) && build && *build &&
      record.failures >= kFirmwareTrialMaxFailures &&
      std::strcmp(record.failedBuild, build) == 0;
}

}  // namespace lightweaver

// Before the restart into a new version (LightweaverFirmwareUpdate.cpp).
bool armLightweaverFirmwareTrial(const char* buildId, bool needsWifi);
void cancelLightweaverFirmwareTrial();
// Right after the crash recorder has read the last start-up. May not return.
void beginLightweaverFirmwareTrial(bool crashLoop);
// Once per loop. May not return.
void handleLightweaverFirmwareTrial(uint32_t nowMs, bool wifiJoined);
bool lightweaverFirmwareTrialActive();
bool lightweaverFirmwareTrialRefuses(const char* buildId);
const lightweaver::FirmwareTrialRecord& lightweaverFirmwareTrialRecord();
