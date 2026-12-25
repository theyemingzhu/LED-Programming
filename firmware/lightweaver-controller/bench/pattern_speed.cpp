// How long the card needs to work out a pattern, measured on the card itself:
//
//   pio run -e pattern-speed -t upload --upload-port <port>, then read the
//   serial log (115200). Flash the normal firmware again afterwards.
//
// It drives no lights and writes nothing: it only draws every signature pattern,
// and a few from banks 2 and 3, into memory through the real entry point
// (renderProceduralPattern), with a position table. One line per pattern and
// light count: the average time of a frame in microseconds. "fixed" is the part
// that does not grow with the lights. It repeats every 20 seconds.
#include <Arduino.h>

#include "LightweaverPatternBank.h"
#include "LightweaverPatterns.h"
#include "LightweaverShapeMap.h"
#include "LightweaverSignatureBank.h"

KaleidoscopeSample sampleKaleidoscope(const KaleidoscopeMappingConfig*, uint16_t) { return KaleidoscopeSample{}; }
namespace lightweaver {
const NativeRecipe* findNativeRecipe(const char*) { return nullptr; }
}

using namespace lightweaver;

constexpr uint16_t kCounts[] = {41, 600, 1000};
constexpr uint16_t kMost = 1000;
constexpr uint32_t kFrames = 12;
static CRGB canvas[kMost];

// Four rings of lights, as on a carved round piece.
static void loadTable(uint16_t count) {
  ShapePixel* px = static_cast<ShapePixel*>(malloc(sizeof(ShapePixel) * count));
  for (uint16_t i = 0; i < count; i++) {
    const float radius = 0.125f * (1 + i * 4 / count);
    const float turn = 6.2831853f * float(i * 4 % count) / count;
    px[i] = shapePixelFromXY(0.5f + radius * cosf(turn), 0.5f + radius * sinf(turn));
  }
  shapeMapSwap(px, count, "speed", 1);
}

static uint32_t frameUs(const String& id, uint16_t count) {
  PatternModifiers mods;
  mods.hasPatternClock = true;
  uint32_t total = 0;
  for (uint32_t frame = 0; frame < kFrames; frame++) {
    mods.patternClockMs = 754321U + frame * 4100U;
    const uint32_t started = micros();
    renderProceduralPattern(id, canvas, count, 0, mods);
    total += micros() - started;
  }
  return total / kFrames;
}

static void measure(const char* name) {
  const String id(name);
  uint32_t us[3];
  for (uint8_t n = 0; n < 3; n++) {
    loadTable(kCounts[n]);
    us[n] = frameUs(id, kCounts[n]);
    delay(1);
  }
  const float each = float(us[2] - us[1]) / (kCounts[2] - kCounts[1]);
  Serial.printf("SPEED %-18s 41=%lu 600=%lu 1000=%lu each=%.2f fixed=%.0f\n", name, (unsigned long)us[0],
                (unsigned long)us[1], (unsigned long)us[2], each, us[1] - each * kCounts[1]);
}

void setup() {
  Serial.begin(115200);
  delay(3000);
}

void loop() {
  Serial.printf("SPEED begin cpu=%lu\n", (unsigned long)getCpuFrequencyMhz());
  for (uint8_t id = 0; id < kSignaturePatternCount; id++) measure(signaturePatternId(id));
  for (uint8_t id = 0; id < bankPatternCount(); id += 7) measure(bankPatternId(id));
  Serial.println("SPEED end");
  delay(20000);
}
