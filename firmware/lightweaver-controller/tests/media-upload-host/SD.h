#pragma once
#include "FS.h"
enum HostCardType { CARD_NONE, CARD_SDHC };
struct HostSd : fs::FS {
  HostCardType card = CARD_NONE;
  HostCardType cardType() const { return card; }
  bool begin(int) { return card != CARD_NONE; }
};
extern HostSd SD;
