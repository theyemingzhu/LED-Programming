// Runs the shipped LightweaverPageText.h against a String that garbles its text
// past 65,535 bytes the way the ESP32 core's does.
#include <cassert>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <string>

struct __FlashStringHelper;
class String {
 public:
  bool reserve(size_t bytes) { value_.reserve(bytes); return true; }
  bool concat(const char* text, unsigned int length) {
    if (value_.size() > 65535) return false;
    value_.append(text, length);
    return value_.size() <= 65535;
  }
  const char* c_str() const { return value_.c_str(); }
  size_t length() const { return value_.size(); }
 private:
  std::string value_;
};
#include "LightweaverPageText.h"

static std::string sent(const LwPageText& page) {
  std::string out;
  page.sendTo([&](const char* data, size_t length) {
    assert(length <= LwPageText::kPartBytes);
    out.append(data, length);
    return true;
  });
  return out;
}

int main() {
  std::string expected;
  LwPageText page;
  for (int i = 0; expected.size() < 72901; i++) {
    const std::string piece = "<" + std::to_string(i) + std::string((i * 37) % 9000, char('a' + i % 26)) + ">";
    expected += piece;
    if (i % 2) page += piece.c_str();
    else page += reinterpret_cast<const __FlashStringHelper*>(piece.c_str());
  }
  assert(page.complete());
  assert(page.length() == expected.size());
  assert(sent(page) == expected);

  // Exactly one full part, and nothing at all.
  LwPageText full;
  full += std::string(LwPageText::kPartBytes, 'x').c_str();
  assert(full.complete() && full.length() == LwPageText::kPartBytes && sent(full).size() == full.length());
  LwPageText empty;
  empty += "";
  assert(empty.complete() && empty.length() == 0 && sent(empty).empty());

  // A page too long to hold says so, so it is never sent in half.
  LwPageText over;
  over += std::string(LwPageText::kPartBytes * LwPageText::kMaxParts + 1, 'y').c_str();
  assert(!over.complete());
  std::puts("page-text: ok");
}
