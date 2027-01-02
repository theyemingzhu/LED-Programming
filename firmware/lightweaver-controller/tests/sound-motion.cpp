// Host driver for LightweaverSoundMotion.h and LightweaverFlashGuard.h.
//   T ms bass mid hi alive          -> "presence"
//   A style u v a index             -> "light hue rich spark"
//   P n x0 y0 x1 y1 ...             -> "u v a" for each light (x -1: no place)
//   L index total                   -> "u v a" of a piece with no table
//   G ms goal                       -> guarded level

#include <cstdio>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

#include "LightweaverSoundMotion.h"

using namespace lightweaver;

int main() {
  SoundMotionState motion;
  FlashGuard guard;
  std::string line;
  uint32_t tables = 0;
  while (std::getline(std::cin, line)) {
    std::istringstream in(line);
    std::string op;
    in >> op;
    if (op == "T") {
      uint32_t ms; float raw[3]; int alive;
      in >> ms >> raw[0] >> raw[1] >> raw[2] >> alive;
      motion.tick(ms, raw, alive != 0);
      std::printf("%.6f\n", motion.presence);
    } else if (op == "A") {
      int style; MotionPlace place;
      in >> style >> place.u >> place.v >> place.a >> place.index;
      const MotionEffect e = motionAt(static_cast<uint8_t>(style), motion, place);
      std::printf("%.6f %d %.6f %.6f\n", e.light, e.hue, e.rich, e.spark);
    } else if (op == "P") {
      int count; in >> count;
      std::vector<ShapePixel> pixels(count);
      for (ShapePixel& pixel : pixels) { in >> pixel.x >> pixel.y; pixel.r = pixel.a = 0; }
      ShapeMapState table;
      table.pixels = pixels.data();
      table.count = static_cast<uint16_t>(count);
      table.layoutKey = ++tables;
      motionPlaces().refresh(table);
      for (int i = 0; i < count; i++) {
        const MotionPlace p = motionPlaces().at(static_cast<uint16_t>(i), static_cast<uint16_t>(count));
        std::printf("%s%.6f %.6f %.6f", i ? " " : "", p.u, p.v, p.a);
      }
      std::printf("\n");
    } else if (op == "L") {
      int index, total; in >> index >> total;
      const MotionPlace p = MotionPlaces{}.at(static_cast<uint16_t>(index), static_cast<uint16_t>(total));
      std::printf("%.6f %.6f %.6f\n", p.u, p.v, p.a);
    } else if (op == "G") {
      uint32_t ms; float goal;
      in >> ms >> goal;
      std::printf("%.6f\n", guard.step(goal, ms));
    }
  }
  return 0;
}
