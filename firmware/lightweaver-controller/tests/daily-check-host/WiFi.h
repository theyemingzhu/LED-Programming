#pragma once
#include "Arduino.h"
enum { WL_CONNECTED = 3 };
struct IPAddress {
  uint32_t value;
  IPAddress(int a, int b, int c, int d) : value((uint32_t(a) << 24) | (uint32_t(b) << 16) | (uint32_t(c) << 8) | uint32_t(d)) {}
  bool operator!=(const IPAddress& other) const { return value != other.value; }
};
struct HostWiFi {
  bool joined = true;
  int status() const { return joined ? WL_CONNECTED : 0; }
  IPAddress localIP() const { return joined ? IPAddress(192, 168, 1, 9) : IPAddress(0, 0, 0, 0); }
};
extern HostWiFi WiFi;
