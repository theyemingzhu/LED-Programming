// Host test for Evolve (LightweaverEvolve.h). Built and run by evolve.mjs.
#include <cmath>
#include <cstdio>
#include <cstdint>

#include "LightweaverEvolve.h"

using namespace lightweaver;

static int failures = 0;
#define CHECK(cond, msg) do { if (!(cond)) { std::fprintf(stderr, "FAIL: %s (%s:%d)\n", msg, __FILE__, __LINE__); failures++; } } while (0)

int main() {
  // The pace stays between 0.58 and 1.42 and averages 1 over its long cycle.
  double sum = 0; float lo = 9, hi = 0; long n = 0;
  for (uint32_t ms = 0; ms < 97u * 233u * 1000u; ms += 250) {
    const float p = evolvePace(ms);
    lo = p < lo ? p : lo; hi = p > hi ? p : hi; sum += p; n++;
  }
  CHECK(lo >= 0.579f && hi <= 1.421f, "pace stays within 0.58 .. 1.42");
  CHECK(lo < 0.65f && hi > 1.35f, "pace really leans both ways");
  CHECK(std::fabs(sum / n - 1.0) < 0.001, "pace averages 1: Evolve never makes a look faster or slower overall");

  // Hue leans at most 10 of 256 either way.
  int hmin = 99, hmax = -99;
  for (uint32_t ms = 0; ms < 311000u; ms += 100) {
    const int h = evolveHue(ms);
    hmin = h < hmin ? h : hmin; hmax = h > hmax ? h : hmax;
  }
  CHECK(hmin == -10 && hmax == 10, "hue leans 10 of 256 each way");

  // No short repeat: pace and hue are never both back where they started within an hour,
  // except at the very start.
  const float p0 = evolvePace(0); const int h0 = evolveHue(0);
  int repeats = 0;
  for (uint32_t ms = 5000; ms < 3600000u; ms += 500) {
    if (std::fabs(evolvePace(ms) - p0) < 0.002f && evolveHue(ms) == h0 &&
        std::fabs(evolvePace(ms + 2000) - evolvePace(2000)) < 0.002f) repeats++;
  }
  CHECK(repeats == 0, "the pace and colour do not come round again within an hour");

  // Continuous: no jump between frames (33 ms apart).
  float worst = 0;
  for (uint32_t ms = 0; ms < 400000u; ms += 33) {
    const float d = std::fabs(evolvePace(ms + 33) - evolvePace(ms));
    worst = d > worst ? d : worst;
  }
  CHECK(worst < 0.001f, "the pace changes smoothly frame to frame");

  if (failures) return 1;
  std::printf("evolve: ok\n");
  return 0;
}
