#include "LightweaverVersionStamp.h"

#ifndef LW_FIRMWARE_VERSION
#define LW_FIRMWARE_VERSION "0.0.0"
#endif
#ifndef LW_BUILD_ID
#define LW_BUILD_ID "dev"
#endif
#ifndef LW_BUILD_NUMBER
#define LW_BUILD_NUMBER 0
#endif

// .rodata_custom_desc is kept by the ESP-IDF linker script directly after the
// esp_app_desc_t block, so the stamp lands within the first few hundred bytes of
// the image. If a toolchain change moves it, the release check
// (scripts/check-firmware-stamp.mjs) fails the build instead of shipping a card
// Studio cannot identify over USB.
extern const LwVersionStamp lwVersionStamp;
const LwVersionStamp lwVersionStamp __attribute__((used, section(".rodata_custom_desc"))) = {
    {'L', 'W', 'S', 'T', 'A', 'M', 'P', '1'},
    LW_FIRMWARE_VERSION,
    LW_BUILD_ID,
    static_cast<uint32_t>(LW_BUILD_NUMBER),
    {0},
    {'L', 'W', 'E', 'N', 'D', '0', '0', '1'},
};
