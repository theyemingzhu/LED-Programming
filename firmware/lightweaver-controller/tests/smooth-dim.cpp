#include <cassert>
#include <cstdint>
#include <cstdio>
#include <cmath>
#include <vector>

#include "../src/LightweaverOutputPolicy.h"
#include "../src/LightweaverSmoothDim.h"

struct Px { uint8_t r, g, b; };

// What the strip shows for one frame: FastLED scales by byte/255 (floor-ish).
static double shown(uint8_t v, SmoothDimSplit d, uint32_t frame, uint32_t idx) {
  Px p{v, v, v};
  Px buf[1] = {p};
  // Use a distinct index per pixel so the noise differs across pixels.
  std::vector<Px> big(idx + 1, p);
  smoothDimApply(big.data(), uint16_t(idx + 1), d.residual, true, frame);
  return double(big[idx].r) * d.byte / 255.0;
}

int main() {
  // Whole-byte requests are untouched: byte identical to the old path.
  for (int b = 0; b <= 255; b++) {
    SmoothDimSplit s = smoothDimSplit(uint16_t(b * 257));
    assert(s.byte == b && s.residual == 65535);
  }

  // Never above the request, for every 16-bit master.
  for (uint32_t m = 0; m <= 65535; m++) {
    SmoothDimSplit s = smoothDimSplit(uint16_t(m));
    assert(uint32_t(s.byte) * 257U >= m);
    assert(uint32_t(s.byte) * 257U < m + 257U);
    double eff = double(s.byte) * 257.0 * (double(s.residual) / 65535.0);
    assert(eff <= double(m) + 1e-6);
    assert(eff >= double(m) - 257.0 * 0.01 - 1.0 || m < 8);
  }

  // Slow fade at low brightness: mean shown level over many frames is monotonic
  // and steps by far less than the 8-bit byte step (1/255 of full scale).
  const uint8_t value = 200;
  const int frames = 512, pixels = 256;
  double prev = -1, maxStep = 0, maxOver = 0;
  for (uint32_t m = 1; m <= 2570; m += 10) {  // master 0..~10 percent
    SmoothDimSplit s = smoothDimSplit(uint16_t(m));
    double sum = 0;
    for (int f = 0; f < frames; f++) {
      std::vector<Px> buf(pixels, Px{value, value, value});
      smoothDimApply(buf.data(), pixels, s.residual, true, uint32_t(f));
      for (int i = 0; i < pixels; i++) sum += double(buf[i].r) * s.byte / 255.0;
    }
    double mean = sum / (double(frames) * pixels);
    double exact = double(value) * double(m) / 65535.0;
    if (mean - exact > maxOver) maxOver = mean - exact;
    if (prev >= 0) {
      assert(mean >= prev - 0.02);  // monotonic within noise
      double step = mean - prev;
      if (step > maxStep) maxStep = step;
    }
    prev = mean;
  }
  // Old path: value 200 at byte steps moves 200/255 = 0.78 levels per byte step.
  // New path steps are 10/65535*200 = 0.03 levels per fade step.
  assert(maxStep < 0.08);
  assert(maxOver < 0.05);  // mean never meaningfully above the exact request

  // Without temporal dithering the prescale is floor: never above exact.
  for (uint32_t m = 1; m <= 65535; m += 97) {
    SmoothDimSplit s = smoothDimSplit(uint16_t(m));
    for (int v = 0; v <= 255; v += 5) {
      Px px[1] = {{uint8_t(v), uint8_t(v), uint8_t(v)}};
      smoothDimApply(px, 1, s.residual, false, 0);
      double out = double(px[0].r) * s.byte / 255.0;
      assert(out <= double(v) * double(m) / 65535.0 + 1e-6 + (v ? 0.0 : 0.0));
    }
  }

  // compose16 and the byte form agree with the old rounding on the policy cases.
  OutputBrightnessInputs in{};
  in.brightnessLimit = 0.45f;
  in.lookBrightness = 0.35f;
  assert(composeOutputBrightness(in, OUTPUT_LOCAL) == 40);
  in = OutputBrightnessInputs{};
  in.blackedOut = true;
  assert(composeOutputBrightness16(in, OUTPUT_LOCAL) == 0);
  in = OutputBrightnessInputs{};
  assert(composeOutputBrightness16(in, OUTPUT_LOCAL) == 65535);
  in.brightnessLimit = 7.0f;  // above 1 is read as 1: never raises
  assert(composeOutputBrightness16(in, OUTPUT_LOCAL) == 65535);
  std::puts("smooth-dim ok");
  return 0;
}
