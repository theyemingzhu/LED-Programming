#pragma once
#include "Arduino.h"
struct Preferences {
  bool begin(const char*, bool) { return true; }
  void end() {}
  bool isKey(const char* key) { return board.flash.count(key) != 0; }
  size_t getBytesLength(const char* key) { return board.flash[key].size(); }
  size_t getBytes(const char* key, void* into, size_t size) { memcpy(into, board.flash[key].data(), size); return size; }
  size_t putBytes(const char* key, const void* from, size_t size) {
    const uint8_t* bytes = static_cast<const uint8_t*>(from);
    board.flash[key].assign(bytes, bytes + size);
    board.flashWrites++;
    return size;
  }
};
