#pragma once

#if defined(ARDUINO_ARCH_ESP32)
#include <ArduinoJson.h>
class WebServer;

enum class ControllerJob : uint8_t {
  None, Firmware, Restart, Joining, Wiring, Candidate, Project, Media
};

ControllerJob runtimeControllerJob();
bool runtimeWiringDiscoveryActive();
bool lightweaverWifiJoinInFlight();
const char* controllerUsbWifiBusyReason();
void retireUsbWifiAuthority();
void noteControllerJob(ControllerJob job, bool complete = false);
void pollController();
void writeControllerStatus(JsonDocument& doc);
void changeController(WebServer& web, JsonDocument& doc);
bool admitControllerMutation(WebServer& web);
bool admitControllerFrame(JsonVariantConst proof);
#endif
