#pragma once

#include <stdint.h>

// Fixed-format version stamp, readable over USB with one 4 KB read at the start
// of the app image (see packages/installer-core/src/firmware-stamp.js, which
// documents the byte layout and must stay in step with this struct).
struct LwVersionStamp {
  char magic[8];
  char version[24];
  char buildId[48];
  uint32_t buildNumber;
  uint8_t reserved[36];
  char endMagic[8];
};

static_assert(sizeof(LwVersionStamp) == 128, "version stamp must stay 128 bytes");

extern const LwVersionStamp lwVersionStamp;
