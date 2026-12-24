#pragma once
// The text of a page the card serves, kept in parts.
//
// Past 65,535 bytes one Arduino String garbles its text: changeBuffer keeps the
// old length in a uint16_t, so what is added next lands 65,536 bytes too early.
// The owner's page passed that size when it got its playlist, and showed no
// looks at all (bench card, 2026-12-24). Parts of a fixed size stay far below
// it, and need no single large block of memory.
//
// Used like the String it replaces: `page += F("...")`.

#include <Arduino.h>

class LwPageText {
 public:
  static constexpr size_t kPartBytes = 16384;
  static constexpr size_t kMaxParts = 12;

  LwPageText& operator+=(const __FlashStringHelper* text) {
    // Flash is memory-mapped on the ESP32-S3, so a flash pointer reads directly.
    return add(reinterpret_cast<const char*>(text));
  }
  LwPageText& operator+=(const char* text) { return add(text); }
  LwPageText& operator+=(const String& text) { return add(text.c_str(), text.length()); }

  size_t length() const { return length_; }
  // False once any text was lost: the page must not be sent.
  bool complete() const { return complete_; }

  // write(data, length) returns false to stop.
  template <typename Write>
  void sendTo(Write write) const {
    for (size_t i = 0; i < count_; i++) {
      if (!write(parts_[i].c_str(), parts_[i].length())) return;
    }
  }

 private:
  LwPageText& add(const char* text) { return add(text, text ? strlen(text) : 0); }
  LwPageText& add(const char* text, size_t left) {
    while (left && complete_) {
      if (!count_ || parts_[count_ - 1].length() >= kPartBytes) {
        if (count_ == kMaxParts || !parts_[count_].reserve(kPartBytes)) { complete_ = false; break; }
        count_++;
      }
      String& part = parts_[count_ - 1];
      const size_t room = kPartBytes - part.length();
      const size_t taken = left < room ? left : room;
      if (!part.concat(text, taken)) { complete_ = false; break; }
      text += taken;
      left -= taken;
      length_ += taken;
    }
    return *this;
  }

  String parts_[kMaxParts];
  size_t count_ = 0;
  size_t length_ = 0;
  bool complete_ = true;
};
