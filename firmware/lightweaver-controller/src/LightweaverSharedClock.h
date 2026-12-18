#pragma once

#include <stdint.h>

// The animation clock of one zone, and the one way an outside request moves it.
//
// Each zone integrates speed into its own clock (see advanceZoneAnimationClock
// in main.cpp, which calls this) so a change of speed never teleports a look.
// Capability `sharedClock`: POST /api/control { "clockMs": N } puts every zone's
// clock at N, so cards given the same N at the same moment show the same phase
// of the same look at the same speed. Nothing else changes: no restart, no
// blanking, no storage write. The card never asks for this; Studio sends it
// when a person presses something in "All together".
//
// Pure data and arithmetic, no Arduino dependency: tests/shared-clock.cpp runs
// this header on a host.

static constexpr uint8_t LW_SHARED_CLOCK_VERSION = 1;

struct ZoneAnimationClock {
  uint32_t virtualMs = 0;
  uint32_t lastNow = 0;
  uint32_t remainderQ10 = 0;
  bool started = false;
  // A requested value waits here until the zone is next drawn, so the clock is
  // never touched from outside the draw loop. pendingAt is the card's own
  // uptime when the request arrived: the draw applies the time that passed
  // since then, so the value lands as of the request and not as of the frame.
  bool pendingSet = false;
  uint32_t pendingMs = 0;
  uint32_t pendingAt = 0;
};

// millis() wraps every ~49.7 days; unsigned subtraction gives the true elapsed
// time across the wrap, which is why the delta is taken rather than the total.
inline uint32_t lwZoneClockAdvance(ZoneAnimationClock& clock, uint32_t now, float speed) {
  if (clock.pendingSet) {
    clock.pendingSet = false;
    clock.started = true;
    clock.virtualMs = clock.pendingMs;
    clock.remainderQ10 = 0;
    // A draw that began before the request arrived counts no time at all.
    clock.lastNow = static_cast<int32_t>(now - clock.pendingAt) >= 0 ? clock.pendingAt : now;
  }
  if (!clock.started) {
    clock.started = true;
    clock.lastNow = now;
    clock.virtualMs = now;
    return clock.virtualMs;
  }
  const uint32_t elapsed = now - clock.lastNow;
  clock.lastNow = now;
  if (speed > 0.0f && elapsed) {
    uint32_t speedQ10 = static_cast<uint32_t>(speed * 1024.0f + 0.5f);
    if (speedQ10 == 0) speedQ10 = 1;
    const uint64_t advanceQ10 = static_cast<uint64_t>(elapsed) * speedQ10 + clock.remainderQ10;
    clock.virtualMs += static_cast<uint32_t>(advanceQ10 >> 10);
    clock.remainderQ10 = static_cast<uint32_t>(advanceQ10 & 1023U);
  }
  return clock.virtualMs;
}

// Ask every clock to take `clockMs`, as of the card's uptime `at`.
inline void lwZoneClocksRequestSet(ZoneAnimationClock* clocks, uint8_t count, uint32_t clockMs, uint32_t at) {
  for (uint8_t i = 0; i < count; i++) {
    clocks[i].pendingSet = true;
    clocks[i].pendingMs = clockMs;
    clocks[i].pendingAt = at;
  }
}

// Real time since a zone began the pattern it is playing. Speed does not scale
// it and it never wraps: it stops at the top, so a pattern that has settled
// (Bedtime, Fire to embers) stays settled however long the card runs. It
// starts again when the zone's pattern changes, when the look is started
// again, and when the card restarts.
struct ZonePatternElapsed {
  uint32_t key = 0;
  uint32_t lastNow = 0;
  uint32_t elapsedMs = 0;
  bool started = false;
};

inline uint32_t lwPatternKey(const char* id) {
  uint32_t hash = 2166136261U;
  for (; id && *id; id++) hash = (hash ^ static_cast<uint8_t>(*id)) * 16777619U;
  return hash;
}

inline uint32_t lwPatternElapsedAdvance(ZonePatternElapsed& state, uint32_t key, uint32_t now) {
  if (!state.started || state.key != key) {
    state.started = true;
    state.key = key;
    state.lastNow = now;
    state.elapsedMs = 0;
    return 0;
  }
  const uint32_t step = now - state.lastNow;
  state.lastNow = now;
  state.elapsedMs = step > 0xFFFFFFFFU - state.elapsedMs ? 0xFFFFFFFFU : state.elapsedMs + step;
  return state.elapsedMs;
}
