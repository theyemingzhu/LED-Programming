// Host driver for LightweaverSoundReaction.h. Reads commands on stdin, one per
// line, prints one result line each, so tests/sound-reaction.mjs can compare the
// shipped C++ with an independent JS statement of the contract.
//
//   E b0..b10 q0 q1 q2 s0 s1 s2 presence   -> "bright hue sat"
//   T ms bass mid hi alive                 -> "slow0 slow1 slow2 presence" (shared state)
//   R n0..nK                               -> "ok|bad b0..b10"  ("nan" = a non-number)
//   I value count                          -> index
//   Z                                      -> reset the shared state

#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

#include "LightweaverSoundReaction.h"

using namespace lightweaver;

int main() {
  SoundReactionState state;
  std::string line;
  while (std::getline(std::cin, line)) {
    std::istringstream in(line);
    std::string op;
    in >> op;
    if (op == "E") {
      uint8_t bytes[LW_REACTION_RECIPE_BYTES];
      for (int i = 0; i < LW_REACTION_RECIPE_BYTES; i++) { int v; in >> v; bytes[i] = static_cast<uint8_t>(v); }
      float q[3], s[3], p;
      for (float& v : q) in >> v;
      for (float& v : s) in >> v;
      in >> p;
      const SoundReactionEffect e = soundReactionEffect(bytes, q, s, p);
      std::printf("%d %d %.6f\n", e.brightScale, e.hueShift, e.satScale);
    } else if (op == "T") {
      unsigned long ms; float b, m, h; int alive;
      in >> ms >> b >> m >> h >> alive;
      state.tick(static_cast<uint32_t>(ms), ShapeBands{b, m, h}, alive != 0);
      std::printf("%.6f %.6f %.6f %.6f\n", state.slow[0], state.slow[1], state.slow[2], state.presence);
    } else if (op == "R") {
      std::vector<double> values;
      std::string token;
      while (in >> token) values.push_back(token == "nan" ? NAN : std::atof(token.c_str()));
      uint8_t out[LW_REACTION_RECIPE_BYTES];
      const bool ok = soundReactionRecipeFromNumbers(values.data(), values.size(), out);
      std::printf("%s", ok ? "ok" : "bad");
      for (int i = 0; i < LW_REACTION_RECIPE_BYTES; i++) std::printf(" %d", out[i]);
      std::printf("\n");
    } else if (op == "I") {
      std::string v; int count;
      in >> v >> count;
      std::printf("%d\n", soundReactionIndexFrom(v == "nan" ? NAN : std::atof(v.c_str()), static_cast<uint8_t>(count)));
    } else if (op == "Z") {
      state = SoundReactionState{};
      std::printf("reset\n");
    }
  }
  return 0;
}
