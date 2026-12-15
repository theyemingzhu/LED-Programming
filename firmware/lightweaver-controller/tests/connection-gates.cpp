#include <cassert>
#include <cstring>

#include "../src/LightweaverProvisioningPolicy.h"

int main() {
  const ProvisioningPhase kPhases[] = {ProvisioningPhase::Factory,
                                       ProvisioningPhase::Ready,
                                       ProvisioningPhase::Recovering};
  // A command-ready card admits every mutation.
  for (ProvisioningPhase phase : kPhases) {
    assert(provisioningMutationAdmitted(phase, true, false, false, false));
    assert(provisioningMutationAdmitted(phase, true, false, false, true));
  }
  // A pending restart or a firmware update blocks even a blank card.
  assert(!provisioningMutationAdmitted(ProvisioningPhase::Factory, false, true, false, false));
  assert(!provisioningMutationAdmitted(ProvisioningPhase::Recovering, false, true, false, true));
  assert(!provisioningMutationAdmitted(ProvisioningPhase::Ready, false, true, false, true));
  // Blank and recovering cards (first config, setup-AP Wi-Fi, safe-mode repair,
  // strip discovery) are admitted without being command-ready.
  assert(provisioningMutationAdmitted(ProvisioningPhase::Factory, false, false, false, false));
  assert(provisioningMutationAdmitted(ProvisioningPhase::Factory, false, false, true, false));
  assert(provisioningMutationAdmitted(ProvisioningPhase::Recovering, false, false, true, false));
  assert(provisioningMutationAdmitted(ProvisioningPhase::Recovering, false, false, false, true));
  // A Ready card that is not command-ready refuses config and wiring.
  assert(!provisioningMutationAdmitted(ProvisioningPhase::Ready, false, false, false, false));
  assert(!provisioningMutationAdmitted(ProvisioningPhase::Ready, false, false, true, false));
  // ... but a Wi-Fi credential change is how a stuck Wi-Fi join is fixed, so it
  // stays open unless a non-Wi-Fi transition (wiring trial etc.) is pending.
  assert(provisioningMutationAdmitted(ProvisioningPhase::Ready, false, false, false, true));
  assert(!provisioningMutationAdmitted(ProvisioningPhase::Ready, false, false, true, true));

  assert(std::strcmp(provisioningWifiNextAction(false, false, false, false), "set-wifi") == 0);
  assert(std::strcmp(provisioningWifiNextAction(false, true, true, true), "set-wifi") == 0);
  assert(std::strcmp(provisioningWifiNextAction(true, false, true, false), "wait") == 0);
  assert(std::strcmp(provisioningWifiNextAction(true, true, true, false), "wait") == 0);
  assert(std::strcmp(provisioningWifiNextAction(true, false, false, false), "join-network") == 0);
  assert(std::strcmp(provisioningWifiNextAction(true, false, false, true), "join-network") == 0);
  assert(std::strcmp(provisioningWifiNextAction(true, true, false, false), "check-network") == 0);
  assert(std::strcmp(provisioningWifiNextAction(true, true, false, true), "none") == 0);
  return 0;
}
