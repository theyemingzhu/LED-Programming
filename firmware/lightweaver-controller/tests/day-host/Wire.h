#pragma once
#include "Arduino.h"
// A DS3231: the first byte written says which register, the rest go in from there.
struct FakeWire {
  std::vector<uint8_t> sent;
  uint8_t at = 0;
  void begin(int, int, uint32_t) {}
  void end() {}
  void beginTransmission(uint8_t) { sent.clear(); }
  void write(uint8_t value) { sent.push_back(value); }
  void write(const uint8_t* from, size_t count) { sent.insert(sent.end(), from, from + count); }
  int endTransmission() {
    if (!board.chipWired) return 2;
    if (sent.empty()) return 0;
    at = sent[0];
    for (size_t i = 1; i < sent.size(); i++) board.chip[at++] = sent[i];
    if (sent.size() > 1) board.chipWrites++;
    return 0;
  }
  int requestFrom(int, int count) { return board.chipWired ? count : 0; }
  int read() { return board.chip[at++]; }
};
inline FakeWire Wire;
