#pragma once
// The stand-ins of tests/media-upload-host, with the few things more that
// LightweaverDailyCheck.cpp uses.
#include "../media-upload-host/Arduino.h"
#include <vector>
struct Restart {};
struct HostEsp { [[noreturn]] void restart() { throw Restart{}; } };
extern HostEsp ESP;
inline void delay(uint32_t) {}
