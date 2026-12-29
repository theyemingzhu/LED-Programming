#include <cassert>
#include <cstring>

#include "../src/LightweaverFirmwareTrial.h"

using namespace lightweaver;

int main() {
  const char* fresh = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  const char* old = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
  FirmwareTrialRecord record;

  // Memory nobody wrote is not a trial.
  std::memset(&record, 0xFF, sizeof(record));
  assert(firmwareTrialAtBoot(record, fresh, true) == FirmwareTrialBoot::None);
  assert(!firmwareTrialRefuses(record, fresh));
  firmwareTrialClear(record);
  assert(firmwareTrialAtBoot(record, fresh, true) == FirmwareTrialBoot::None);

  // The new version runs. One crash is not a loop.
  firmwareTrialArm(record, fresh, false);
  assert(firmwareTrialAtBoot(record, fresh, false) == FirmwareTrialBoot::OnTrial);
  assert(firmwareTrialAtBoot(record, fresh, true) == FirmwareTrialBoot::CrashLoop);
  // The old version runs: the new one did not hold.
  assert(firmwareTrialAtBoot(record, old, false) == FirmwareTrialBoot::CameBack);

  // Watched install: no Wi-Fi is no reason to go back.
  assert(firmwareTrialStep(record, kFirmwareTrialWifiMs, false) == FirmwareTrialStep::Wait);
  assert(firmwareTrialStep(record, kFirmwareTrialMs, false) == FirmwareTrialStep::Passed);
  // Unattended install: it has to come back online.
  firmwareTrialArm(record, fresh, true);
  assert(firmwareTrialStep(record, kFirmwareTrialWifiMs - 1, false) == FirmwareTrialStep::Wait);
  assert(firmwareTrialStep(record, kFirmwareTrialWifiMs, false) == FirmwareTrialStep::NoWifi);
  assert(firmwareTrialStep(record, kFirmwareTrialWifiMs, true) == FirmwareTrialStep::Wait);
  assert(firmwareTrialStep(record, kFirmwareTrialMs, true) == FirmwareTrialStep::Passed);

  // Twice is enough. Another version starts counting again.
  firmwareTrialNoteFailure(record, "crash-loop-after-update");
  assert(!record.active && !firmwareTrialRefuses(record, fresh));
  firmwareTrialArm(record, fresh, true);
  firmwareTrialNoteFailure(record, "a reason that is much longer than the room kept for a reason here");
  assert(firmwareTrialRefuses(record, fresh) && !firmwareTrialRefuses(record, old));
  assert(firmwareTrialReadable(record));
  firmwareTrialArm(record, old, true);
  firmwareTrialNoteFailure(record, "x");
  assert(record.failures == 1 && !firmwareTrialRefuses(record, fresh));
  return 0;
}
