#pragma once
// NVS that remembers: one map for each namespace, kept over a "restart".
#include <map>
#include <string>
#include "Arduino.h"
class Preferences {
 public:
  static std::map<std::string, std::map<std::string, std::string>>& store() {
    static std::map<std::string, std::map<std::string, std::string>> all;
    return all;
  }
  static int& writes() { static int count = 0; return count; }
  bool begin(const char* name, bool readOnly) {
    if (std::string(name).size() > 15 || (readOnly && !store().count(name))) return false;
    space_ = &store()[name]; readOnly_ = readOnly; return true;
  }
  void end() { space_ = nullptr; }
  bool isKey(const char* key) const { return space_->count(key) > 0; }
  bool remove(const char* key) { writes()++; return !readOnly_ && space_->erase(key) > 0; }
  size_t putBytes(const char* key, const void* bytes, size_t count) {
    if (readOnly_ || std::string(key).size() > 15) return 0;
    writes()++; (*space_)[key].assign(static_cast<const char*>(bytes), count); return count;
  }
  size_t getBytesLength(const char* key) const { return isKey(key) ? space_->at(key).size() : 0; }
  size_t getBytes(const char* key, void* out, size_t count) const {
    const std::string& value = space_->at(key);
    if (value.size() > count) return 0;
    std::memcpy(out, value.data(), value.size()); return value.size();
  }
  size_t putString(const char* key, const char* text) { return putBytes(key, text, std::strlen(text)); }
  String getString(const char* key, const char* fallback) const { return isKey(key) ? String(space_->at(key)) : String(fallback); }
 private:
  std::map<std::string, std::string>* space_ = nullptr;
  bool readOnly_ = true;
};
