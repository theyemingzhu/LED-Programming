#pragma once
// A secure client that talks to `hostWebsite`, a function from the bytes of one
// request to the bytes of its answer. It hands the answer out in small, uneven
// pieces and, like the real one, refuses to connect without roots to check with.
#include <functional>
#include <string>
#include "Arduino.h"
extern std::function<std::string(const std::string&)> hostWebsite;
struct HostTls { int open = 0, connects = 0; bool reachable = true; bool stall = false; std::string host; };
extern HostTls hostTls;
class WiFiClientSecure {
 public:
  WiFiClientSecure() { hostTls.open++; }
  ~WiFiClientSecure() { hostTls.open--; }
  void setCACertBundle(const uint8_t* bundle) { bundle_ = bundle; }
  int setTimeout(uint32_t seconds) { return seconds <= 30 ? 0 : -1; }
  void setHandshakeTimeout(unsigned long seconds) { if (seconds > 30) std::abort(); }
  int connect(const char* host, uint16_t port) {
    hostTls.connects++; hostTls.host = host;
    connected_ = hostTls.reachable && bundle_ && ((bundle_[0] << 8) | bundle_[1]) > 100 && port == 443;
    return connected_;
  }
  size_t write(const uint8_t* bytes, size_t count) { if (!connected_) return 0; request_.append(reinterpret_cast<const char*>(bytes), count); return count; }
  int available() {
    answer();
    if (hostTls.stall && at_ > reply_.size() / 2) return 0;
    if (at_ < reply_.size()) return static_cast<int>(std::min<size_t>(reply_.size() - at_, 1 + (at_ * 7) % 1400));
    connected_ = false;
    return 0;
  }
  int read(uint8_t* out, size_t count) {
    const int ready = available();
    if (ready <= 0) return -1;
    const size_t taken = std::min(count, static_cast<size_t>(ready));
    std::memcpy(out, reply_.data() + at_, taken); at_ += taken; return static_cast<int>(taken);
  }
  uint8_t connected() { available(); return connected_; }
  void stop() { connected_ = false; }
 private:
  void answer() { if (!answered_) { answered_ = true; reply_ = hostWebsite(request_); } }
  const uint8_t* bundle_ = nullptr;
  bool connected_ = false, answered_ = false;
  std::string request_, reply_;
  size_t at_ = 0;
};
