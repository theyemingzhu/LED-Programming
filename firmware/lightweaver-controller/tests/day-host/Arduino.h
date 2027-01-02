#pragma once
// Just enough of the board to run LightweaverDay.cpp on a computer, with a clock,
// a flash and a clock part that the test owns. The computer's own clock is never touched.
#include <cstdint>
#include <cstring>
#include <map>
#include <string>
#include <vector>
#include <sys/time.h>
#include <time.h>
struct Board {
  uint32_t ms = 0;
  int64_t clock = 0;                   // what time() answers; 0 after a power cut
  std::map<std::string, std::vector<uint8_t>> flash;
  int flashWrites = 0;
  bool chipWired = false;
  uint8_t chip[16] = {};
  int chipWrites = 0;
};
extern Board board;
inline uint32_t millis() { return board.ms; }
inline time_t hostTime() { return time_t(board.clock); }
inline int hostSetTime(const timeval* tv) { board.clock = tv->tv_sec; return 0; }
#define time(x) hostTime()
#define settimeofday(tv, tz) hostSetTime(tv)
using String = std::string;
