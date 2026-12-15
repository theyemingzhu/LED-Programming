#include <cassert>
#include <cstdint>
#include <vector>

#include "../src/LightweaverConfigValidation.h"
#include "../src/LightweaverSequencePlayback.h"

struct Px { uint8_t r, g, b; };
struct Seg { uint16_t count; bool reversed; };
struct Out { size_t start; uint8_t segmentCount; Seg segments[2]; };

int main() {
  // Colour order: exactly the six known names, nothing else.
  for (const char* ok : {"RGB", "GRB", "BRG", "BGR", "RBG", "GBR"}) {
    assert(isKnownLedColorOrderName(ok));
  }
  for (const char* bad : {"", "rgb", "grb", " GRB", "GRB ", "RGBW", "XYZ", "RRR", "GR"}) {
    assert(!isKnownLedColorOrderName(bad));
  }
  assert(!isKnownLedColorOrderName(nullptr));

  // Uncovered pixels: 10 pixels buffered, outputs cover 0-3 and 6-8.
  // Pixels 4, 5 and 9 hold stale colour and must be driven black.
  std::vector<Px> canvas(10, Px{10, 20, 30});
  std::vector<Px> physical(10, Px{200, 201, 202});
  Out outputs[2] = {
      {0, 1, {{4, false}, {0, false}}},
      {6, 2, {{2, true}, {1, false}}},
  };
  auto identity = [](const Px& p) { return p; };
  assert(copyCanvasToPhysicalOutputs(physical.data(), canvas.data(), 10, outputs, 2, false, identity));
  for (int i : {0, 1, 2, 3, 6, 7, 8}) assert(physical[i].r == 10 && physical[i].g == 20 && physical[i].b == 30);
  for (int i : {4, 5, 9}) assert(physical[i].r == 0 && physical[i].g == 0 && physical[i].b == 0);

  // No outputs at all: the whole buffer goes dark.
  std::vector<Px> stale(5, Px{9, 9, 9});
  assert(copyCanvasToPhysicalOutputs(stale.data(), canvas.data(), 5, outputs, 0, false, identity));
  for (const Px& p : stale) assert(p.r == 0 && p.g == 0 && p.b == 0);

  // Physical (sequence) frames still copy everything 1:1.
  std::vector<Px> phys2(10, Px{1, 1, 1});
  assert(copyCanvasToPhysicalOutputs(phys2.data(), canvas.data(), 10, outputs, 2, true, identity));
  for (const Px& p : phys2) assert(p.r == 10);
  return 0;
}
