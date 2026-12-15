// Runs the shipped LightweaverSharedClock.h on a host: a requested clock value
// lands as of the request, keeps running at the zone's own speed, and two cards
// given the same value at the same moment agree.

#include <cassert>
#include <cstdint>
#include <cstdio>

#include "LightweaverSharedClock.h"

namespace {

void sameValueSamePhase() {
  // Two cards with different uptimes, same look speed, same request instant.
  ZoneAnimationClock a[3], b[3];
  lwZoneClockAdvance(a[0], 1000, 1.0f);       // card A has been running for 1 s
  lwZoneClockAdvance(b[0], 900000, 1.0f);     // card B for 15 minutes
  lwZoneClocksRequestSet(a, 3, 5000, 1040);
  lwZoneClocksRequestSet(b, 3, 5000, 900040);
  // Drawn 16 ms after the request on both.
  assert(lwZoneClockAdvance(a[0], 1056, 1.0f) == 5016);
  assert(lwZoneClockAdvance(b[0], 900056, 1.0f) == 5016);
  // Later frames stay equal.
  assert(lwZoneClockAdvance(a[0], 2040, 1.0f) == lwZoneClockAdvance(b[0], 901040, 1.0f));
  // A zone never drawn before the request still takes the value.
  assert(lwZoneClockAdvance(a[2], 1056, 1.0f) == 5016);
}

void speedAppliesAfterTheSet() {
  ZoneAnimationClock z;
  lwZoneClockAdvance(z, 100, 0.5f);
  lwZoneClocksRequestSet(&z, 1, 10000, 200);
  // 1000 ms later at half speed the clock has moved 500 ms.
  assert(lwZoneClockAdvance(z, 1200, 0.5f) == 10500);
  // Speed 0 holds the clock where it is.
  assert(lwZoneClockAdvance(z, 2200, 0.0f) == 10500);
}

void drawBeforeTheRequestCountsNoTime() {
  ZoneAnimationClock z;
  lwZoneClockAdvance(z, 100, 1.0f);
  lwZoneClocksRequestSet(&z, 1, 777, 5000);
  // The frame in flight was timed at 4990, before the request arrived.
  assert(lwZoneClockAdvance(z, 4990, 1.0f) == 777);
  assert(lwZoneClockAdvance(z, 5010, 1.0f) == 797);
}

void extremesAndWrap() {
  ZoneAnimationClock z;
  lwZoneClockAdvance(z, 10, 1.0f);
  lwZoneClocksRequestSet(&z, 1, 0xFFFFFFFFu, 20);
  assert(lwZoneClockAdvance(z, 20, 1.0f) == 0xFFFFFFFFu);
  assert(lwZoneClockAdvance(z, 25, 1.0f) == 4);  // wraps like every look's clock
  ZoneAnimationClock w;
  lwZoneClocksRequestSet(&w, 1, 0, 0xFFFFFFF0u);  // uptime wraps right after
  assert(lwZoneClockAdvance(w, 0x10u, 1.0f) == 0x20u);
}

void setIsNotARestartAndOrdinaryClocksUnchanged() {
  ZoneAnimationClock z;
  assert(lwZoneClockAdvance(z, 300, 1.0f) == 300);  // first draw starts at uptime, as before
  assert(lwZoneClockAdvance(z, 316, 1.0f) == 316);
  assert(!z.pendingSet);
}

}  // namespace

int main() {
  sameValueSamePhase();
  speedAppliesAfterTheSet();
  drawBeforeTheRequestCountsNoTime();
  extremesAndWrap();
  setIsNotARestartAndOrdinaryClocksUnchanged();
  printf("shared-clock host ok\n");
  return 0;
}
