#pragma once
// Host stand-ins for what LightweaverMedia.cpp uses on the card, so the shipped
// file compiles and runs unmodified (tests/media-upload-commit.mjs).
#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>

class String {
 public:
  String() = default;
  String(const char* value) : value_(value ? value : "") {}
  String(const std::string& value) : value_(value) {}
  explicit String(int value) : value_(std::to_string(value)) {}
  explicit String(unsigned int value) : value_(std::to_string(value)) {}
  explicit String(long value) : value_(std::to_string(value)) {}
  explicit String(unsigned long value) : value_(std::to_string(value)) {}
  const char* c_str() const { return value_.c_str(); }
  size_t length() const { return value_.length(); }
  size_t size() const { return value_.length(); }
  const char* data() const { return value_.data(); }
  char operator[](size_t index) const { return value_[index]; }
  int lastIndexOf(char c) const {
    const size_t at = value_.rfind(c);
    return at == std::string::npos ? -1 : static_cast<int>(at);
  }
  String substring(size_t from) const { return from > value_.size() ? String() : String(value_.substr(from)); }
  String substring(size_t from, size_t to) const {
    return from > value_.size() ? String() : String(value_.substr(from, to - from));
  }
  void trim() {
    while (!value_.empty() && std::isspace(static_cast<unsigned char>(value_.back()))) value_.pop_back();
    while (!value_.empty() && std::isspace(static_cast<unsigned char>(value_.front()))) value_.erase(0, 1);
  }
  bool concat(const char* text) { value_ += text; return true; }
  String& operator+=(const String& other) { value_ += other.value_; return *this; }
  friend String operator+(const String& a, const String& b) { return String(a.value_ + b.value_); }
  friend bool operator==(const String& a, const String& b) { return a.value_ == b.value_; }
  friend bool operator!=(const String& a, const String& b) { return a.value_ != b.value_; }
  friend bool operator==(const String& a, const char* b) { return a.value_ == b; }
  friend bool operator!=(const String& a, const char* b) { return a.value_ != b; }
 private:
  std::string value_;
};

using std::max;
using std::min;
extern uint32_t g_hostMillis;
inline uint32_t millis() { return g_hostMillis; }
inline uint32_t micros() { return g_hostMillis * 1000U; }
inline void yield() {}
inline bool psramFound() { return true; }
inline void* ps_malloc(size_t bytes) { return std::malloc(bytes); }
