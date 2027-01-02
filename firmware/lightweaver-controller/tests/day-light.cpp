// Host driver for LightweaverDayLight.h: one case per line in, one answer per line out.
#include <cstdio>
#include <iostream>
#include <string>
#include "LightweaverDayLight.h"
using namespace lightweaver;
int main() {
  std::string kind;
  while (std::cin >> kind) {
    if (kind == "light") {
      DayPlan p; int level[3], sun; double minutes; long long epoch; int offset, lat, lon;
      std::cin >> p.at[0] >> level[0] >> p.at[1] >> level[1] >> p.at[2] >> level[2] >> sun >> lat >> lon >> epoch >> offset >> minutes;
      for (int i = 0; i < 3; i++) p.level[i] = uint8_t(level[i]);
      p.sun = uint8_t(sun); p.hasPlace = 1; p.lat = int16_t(lat); p.lon = int16_t(lon);
      const int evening = dayEveningAt(p, epoch, offset);
      const DayLight l = dayLightAt(p, minutes, evening);
      std::printf("%d %d %d %.9f %.9f %d\n", dayPlanFits(p) ? 1 : 0, evening, l.part, l.level, l.ember, l.nextAt);
    } else if (kind == "ember") {
      int r, g, b, w; std::cin >> r >> g >> b >> w;
      uint8_t x = uint8_t(r), y = uint8_t(g), z = uint8_t(b);
      dayEmber(x, y, z, uint16_t(w));
      std::printf("%d %d %d\n", x, y, z);
    } else if (kind == "chip") {
      long long epoch; std::cin >> epoch;
      uint8_t reg[7]; dayChipFromEpoch(epoch, reg);
      std::printf("%lld %02x %02x %02x %02x %02x %02x %02x\n", (long long)dayEpochFromChip(reg), reg[0], reg[1], reg[2], reg[3], reg[4], reg[5], reg[6]);
    } else if (kind == "offset") {
      DayOffsets o; int count; long long epoch; std::cin >> epoch >> count;
      o.count = uint8_t(count);
      for (int i = 0; i < count; i++) { long long from; int m; std::cin >> from >> m; o.from[i] = from; o.minutes[i] = int16_t(m); }
      std::printf("%d %d\n", dayOffsetsFit(o) ? 1 : 0, dayOffsetAt(o, epoch));
    }
  }
}
