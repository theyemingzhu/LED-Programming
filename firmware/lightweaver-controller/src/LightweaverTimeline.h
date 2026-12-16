#pragma once

// The Timeline on the card (docs/timeline.md, sections 2 and 4).
//
// Everything the card computes about time lives here, Arduino-free, so a host
// test (tests/timeline-golden.mjs) runs it against the same worked cases
// Studio's evaluator is tested with (lightweaver/src/lib/timeline.golden.json).
// main.cpp only asks questions: which Moment, how far in, what mixes how much.
//
// Integer arithmetic only, identical to lightweaver/src/lib/timeline.js:
//   progress  p = min(255, floor(elapsed * 255 / fade))   (255 with no fade)
//   ease      e = floor(p * p * (765 - 2p) / 65025)
//   level     l0 + trunc((l1 - l0) * (t - t0) / (t1 - t0))
//   shuffle   the LCG and constants of SHUFFLE_CONSTANTS
//   per light front = floor(e * (255 + 64) / 255), k from the line place,
//             w = floor(clamp(front - k, 0, 64) * 255 / 64)   (wipe, dissolve)
//   speed     rate r0 + trunc((r1 - r0) * (t - t0) / (t1 - t0)) (display), and
//             pattern time warped(t) = sum of the stretches up to t: flat
//             floor(d * r / 100), a completed piece floor(L * (r0 + r1) / 200),
//             the partial piece floor(x * (2 * r0 * L + (r1 - r0) * x) / (200 * L))
// C integer division truncates toward zero, which is Math.trunc.

#include <cstddef>
#include <cstdint>
#include <cstring>

constexpr uint8_t LW_TIMELINE_VERSION = 1;
constexpr uint8_t LW_MAX_TIMELINE_CUES = 96;
constexpr uint8_t LW_MAX_TIMELINE_POINTS = 64;
constexpr uint8_t LW_MAX_TIMELINE_SPEED_POINTS = 64;
constexpr uint16_t LW_TIMELINE_MIN_RATE = 25;
constexpr uint16_t LW_TIMELINE_MAX_RATE = 400;
// How many 0..255 steps the soft edge of a wipe (and a dissolve's grain) spans.
constexpr int32_t LW_TIMELINE_SWEEP_SOFT = 64;
constexpr uint32_t LW_TIMELINE_DISSOLVE_MULTIPLIER = 2654435761u;
// One fade per Moment at most; a Moment is a playlist entry. Independent
// literal (this header never includes LightweaverTypes.h); LightweaverTypes.h
// static_asserts it equals LW_MAX_PLAYLIST_ENTRIES.
constexpr uint8_t LW_TIMELINE_MAX_MOMENTS = 32;
constexpr uint8_t LW_MAX_TIMELINE_FADES = LW_TIMELINE_MAX_MOMENTS;
constexpr uint32_t LW_TIMELINE_MAX_FADE_MS = 60000;
// "Going to a Moment" blends over this, whatever the Moment's own fade says.
constexpr uint32_t LW_TIMELINE_GOTO_FADE_MS = 1000;
constexpr uint32_t LW_TIMELINE_SHUFFLE_SEED = 1;
constexpr uint32_t LW_TIMELINE_SHUFFLE_MULTIPLIER = 1664525u;
constexpr uint32_t LW_TIMELINE_SHUFFLE_INCREMENT = 1013904223u;
constexpr uint32_t LW_TIMELINE_SHUFFLE_PASS_MULTIPLIER = 2654435761u;
constexpr uint8_t LW_TIMELINE_SHUFFLE_SHIFT = 8;
constexpr uint8_t LW_TIMELINE_MIN_LEVEL = 5;
constexpr uint8_t LW_TIMELINE_MAX_LEVEL = 100;
// A zone index or cue reference that names nothing.
constexpr uint8_t LW_TIMELINE_NO_ZONE = 0xFF;
constexpr uint8_t LW_TIMELINE_OWN_LOOK = 0xFF;
// The frame-rate guard: a per-zone mix that keeps the card under this many
// frames a second for a whole window finishes as a held-picture mix.
constexpr uint16_t LW_TIMELINE_MIN_MIX_FPS = 20;
constexpr uint32_t LW_TIMELINE_FPS_WINDOW_MS = 1000;
// The most Moments one tick catches up after a stall (see lwTimelineTick).
constexpr uint16_t LW_TIMELINE_MAX_CATCH_UP = 256;

enum LwFadeKind : uint8_t {
  LW_FADE_BLEND = 0,
  LW_FADE_DARK = 1,
  LW_FADE_CUT = 2,
  // Wipe and Dissolve are a Blend whose amount is per light (lwTimelineLightAmount).
  LW_FADE_WIPE = 3,
  LW_FADE_DISSOLVE = 4,
};

// Which way a wipe travels along the line of lights. Only a wipe reads it.
enum LwWipeDir : uint8_t {
  LW_WIPE_FORWARD = 0,  // from the first light to the last
  LW_WIPE_BACK = 1,     // from the last to the first
  LW_WIPE_OUT = 2,      // from the middle out to both ends
  LW_WIPE_IN = 3,       // from both ends in to the middle
};

enum LwTimelineEnd : uint8_t {
  LW_TIMELINE_END_REPEAT = 0,
  LW_TIMELINE_END_SHUFFLE = 1,
  LW_TIMELINE_END_HOLD = 2,
};

enum LwTimelineMode : uint8_t {
  LW_TIMELINE_STEADY = 0,  // nothing mixes (also the whole of a Cut)
  LW_TIMELINE_LAYERS = 1,  // same comp: each zone mixes on its own
  LW_TIMELINE_HELD = 2,    // a held picture of the outgoing Moment under this one
  LW_TIMELINE_DARK = 3,    // through dark
};

inline bool lwTimelineFadeKindFrom(const char* text, uint8_t& out) {
  if (!text) return false;
  if (std::strcmp(text, "blend") == 0) { out = LW_FADE_BLEND; return true; }
  if (std::strcmp(text, "dark") == 0) { out = LW_FADE_DARK; return true; }
  if (std::strcmp(text, "cut") == 0) { out = LW_FADE_CUT; return true; }
  if (std::strcmp(text, "wipe") == 0) { out = LW_FADE_WIPE; return true; }
  if (std::strcmp(text, "dissolve") == 0) { out = LW_FADE_DISSOLVE; return true; }
  return false;
}

inline const char* lwTimelineFadeKindName(uint8_t kind) {
  switch (kind) {
    case LW_FADE_DARK: return "dark";
    case LW_FADE_CUT: return "cut";
    case LW_FADE_WIPE: return "wipe";
    case LW_FADE_DISSOLVE: return "dissolve";
    default: return "blend";
  }
}

inline bool lwTimelineWipeDirFrom(const char* text, uint8_t& out) {
  if (!text) return false;
  if (std::strcmp(text, "forward") == 0) { out = LW_WIPE_FORWARD; return true; }
  if (std::strcmp(text, "back") == 0) { out = LW_WIPE_BACK; return true; }
  if (std::strcmp(text, "out") == 0) { out = LW_WIPE_OUT; return true; }
  if (std::strcmp(text, "in") == 0) { out = LW_WIPE_IN; return true; }
  return false;
}

inline const char* lwTimelineWipeDirName(uint8_t dir) {
  return dir == LW_WIPE_BACK ? "back" : dir == LW_WIPE_OUT ? "out" : dir == LW_WIPE_IN ? "in" : "forward";
}

// The fades that mix two pictures (everything but Through dark and Cut).
inline bool lwTimelineFadeMixes(uint8_t kind) {
  return kind == LW_FADE_BLEND || kind == LW_FADE_WIPE || kind == LW_FADE_DISSOLVE;
}

// How a mix spreads along the lights: wipe, dissolve, or blend (one amount)
// for every other kind.
inline uint8_t lwTimelineMixKind(uint8_t kind) {
  return (kind == LW_FADE_WIPE || kind == LW_FADE_DISSOLVE) ? kind : static_cast<uint8_t>(LW_FADE_BLEND);
}

inline bool lwTimelineEndFrom(const char* text, uint8_t& out) {
  if (!text) return false;
  if (std::strcmp(text, "repeat") == 0) { out = LW_TIMELINE_END_REPEAT; return true; }
  if (std::strcmp(text, "shuffle") == 0) { out = LW_TIMELINE_END_SHUFFLE; return true; }
  if (std::strcmp(text, "hold") == 0) { out = LW_TIMELINE_END_HOLD; return true; }
  return false;
}

inline const char* lwTimelineEndName(uint8_t end) {
  return end == LW_TIMELINE_END_SHUFFLE ? "shuffle" : end == LW_TIMELINE_END_HOLD ? "hold" : "repeat";
}

// ---- ease ------------------------------------------------------------------

inline uint8_t lwTimelineEaseStep(int32_t p) {
  const int32_t q = p < 0 ? 0 : p > 255 ? 255 : p;
  return static_cast<uint8_t>((q * q * (765 - 2 * q)) / 65025);
}

inline uint8_t lwTimelineProgress8(uint32_t elapsedMs, uint32_t fadeMs) {
  if (fadeMs == 0) return 255;
  if (elapsedMs == 0) return 0;
  const uint64_t p = (static_cast<uint64_t>(elapsedMs) * 255u) / fadeMs;
  return p > 255 ? 255 : static_cast<uint8_t>(p);
}

inline uint8_t lwTimelineEase8(uint32_t elapsedMs, uint32_t fadeMs) {
  return lwTimelineEaseStep(lwTimelineProgress8(elapsedMs, fadeMs));
}

// `out + (in - out) * amount / 255`, per channel, truncating toward zero.
inline uint8_t lwTimelineMix8(uint8_t out, uint8_t in, uint8_t amount) {
  const int32_t delta = static_cast<int32_t>(in) - static_cast<int32_t>(out);
  return static_cast<uint8_t>(static_cast<int32_t>(out) + (delta * amount) / 255);
}

// Mixes `count` bytes of the live frame toward themselves from a held frame:
// live = held + (live - held) * amount / 255. amount 255 leaves live as it is,
// 0 shows the held frame. In place; no allocation.
inline void lwTimelineMixBytes(uint8_t* live, const uint8_t* held, size_t count, uint8_t amount) {
  if (amount == 255 || live == nullptr || held == nullptr) return;
  for (size_t i = 0; i < count; i++) live[i] = lwTimelineMix8(held[i], live[i], amount);
}

// ---- per-light amount (Wipe and Dissolve) -------------------------------------
//
// Light i of a line of n lights, e (0..255) into the transition:
//   front = floor(e * (255 + S) / 255), S = 64
//   u     = n > 1 ? floor(i * 255 / (n - 1)) : 0
//   wipe  k = forward u | back 255 - u | out |2u - 255| | in 255 - |2u - 255|
//   dissolve k = ((i + 1) * 2654435761 mod 2^32) >> 24
//   w     = floor(clamp(front - k, 0, S) * 255 / S)
// e = 0 gives every w 0 and e = 255 every w 255 (front reaches 319 >= 255 + 64).

inline uint16_t lwTimelineSweepFront(uint8_t e) {
  return static_cast<uint16_t>((static_cast<uint32_t>(e) * (255u + LW_TIMELINE_SWEEP_SOFT)) / 255u);
}

// k for a wipe from u (the light's place on the line, 0..255).
inline uint8_t lwTimelineWipeKey(uint8_t dir, uint32_t u) {
  const int32_t centred = 2 * static_cast<int32_t>(u) - 255;
  const int32_t away = centred < 0 ? -centred : centred;
  switch (dir) {
    case LW_WIPE_BACK: return static_cast<uint8_t>(255u - u);
    case LW_WIPE_OUT: return static_cast<uint8_t>(away);
    case LW_WIPE_IN: return static_cast<uint8_t>(255 - away);
    default: return static_cast<uint8_t>(u);
  }
}

inline uint8_t lwTimelineDissolveKey(uint32_t i) {
  return static_cast<uint8_t>(((i + 1u) * LW_TIMELINE_DISSOLVE_MULTIPLIER) >> 24);
}

// w from front and k. (front - k) is 0..64 after the clamp, so * 255 / 64 is
// exact as a shift.
inline uint8_t lwTimelineSweepWeight(uint16_t front, uint8_t k) {
  int32_t d = static_cast<int32_t>(front) - static_cast<int32_t>(k);
  if (d <= 0) return 0;
  if (d >= LW_TIMELINE_SWEEP_SOFT) return 255;
  return static_cast<uint8_t>((d * 255) >> 6);
}
static_assert(LW_TIMELINE_SWEEP_SOFT == 64, "lwTimelineSweepWeight divides by 64 as a shift");

// The amount of light i of n, one light at a time (the reference the fast
// runs below are tested against). Blend, Dark and Cut give e for every light.
inline uint8_t lwTimelineLightAmount(uint8_t kind, uint8_t dir, uint8_t e, uint32_t i, uint32_t n) {
  if (kind != LW_FADE_WIPE && kind != LW_FADE_DISSOLVE) return e;
  uint8_t k;
  if (kind == LW_FADE_DISSOLVE) {
    k = lwTimelineDissolveKey(i);
  } else {
    const uint32_t u = n > 1 ? static_cast<uint32_t>((static_cast<uint64_t>(i) * 255u) / (n - 1u)) : 0u;
    k = lwTimelineWipeKey(dir, u);
  }
  return lwTimelineSweepWeight(lwTimelineSweepFront(e), k);
}

// Mixes `count` pixels (three bytes each) of `live` toward themselves from
// `held`, light by light: the first pixel is light `first` of a line of `n`,
// the next is first + 1 (first - 1 when `descending`, for a reversed strip
// segment). In place, no allocation, and no division per light: a wipe's u is
// stepped (255 * i = u * (n - 1) + r), a dissolve's k is one multiply.
inline void lwTimelineSweepMixRun(uint8_t* live, const uint8_t* held, uint32_t count, uint8_t kind, uint8_t dir,
                                  uint8_t e, uint32_t first, uint32_t n, bool descending = false) {
  if (live == nullptr || held == nullptr || count == 0) return;
  const uint16_t front = lwTimelineSweepFront(e);
  const bool wipe = kind == LW_FADE_WIPE;
  const uint32_t span = n > 1 ? n - 1u : 1u;
  const uint32_t stepQ = n > 1 ? 255u / span : 0u;
  const uint32_t stepR = n > 1 ? 255u % span : 0u;
  uint32_t i = first;
  uint32_t u = 0;
  uint32_t r = 0;
  if (wipe && n > 1) {
    const uint64_t scaled = static_cast<uint64_t>(i) * 255u;
    u = static_cast<uint32_t>(scaled / span);
    r = static_cast<uint32_t>(scaled % span);
  }
  for (uint32_t p = 0; p < count; p++) {
    const uint8_t k = wipe ? lwTimelineWipeKey(dir, u) : lwTimelineDissolveKey(i);
    const uint8_t w = lwTimelineSweepWeight(front, k);
    uint8_t* px = live + 3u * p;
    const uint8_t* hx = held + 3u * p;
    if (w == 0) {
      px[0] = hx[0];
      px[1] = hx[1];
      px[2] = hx[2];
    } else if (w != 255) {
      px[0] = lwTimelineMix8(hx[0], px[0], w);
      px[1] = lwTimelineMix8(hx[1], px[1], w);
      px[2] = lwTimelineMix8(hx[2], px[2], w);
    }
    if (descending) {
      if (i == 0) break;
      i--;
      if (wipe && n > 1) {
        if (r >= stepR) {
          r -= stepR;
          u -= stepQ;
        } else {
          r = r + span - stepR;
          u -= stepQ + 1u;
        }
      }
    } else {
      i++;
      if (wipe && n > 1) {
        u += stepQ;
        r += stepR;
        if (r >= span) {
          r -= span;
          u++;
        }
      }
    }
  }
}

// The fade a Moment plays: a Cut is 0, any other fade is clamped to the
// Moment's own length (contract section 1, "clamped when it is evaluated").
inline uint32_t lwTimelinePlayedFadeMs(uint32_t wantedMs, uint8_t kind, uint32_t lengthMs) {
  if (kind == LW_FADE_CUT) return 0;
  return wantedMs < lengthMs ? wantedMs : lengthMs;
}

// ---- brightness ------------------------------------------------------------

struct LwTimelinePoint {
  uint32_t atMs = 0;
  uint8_t level = 100;
  // Which Moment this point belongs to (the card stores an index into its
  // timeline id table; the evaluator below never reads it).
  uint8_t owner = 0;
};

// The level (5..100) at `tMs` on `count` points sorted by atMs.
inline uint8_t lwTimelineBrightnessLevelAt(const LwTimelinePoint* points, uint8_t count, uint32_t tMs) {
  if (!points || count == 0) return 100;
  if (tMs <= points[0].atMs) return points[0].level;
  const LwTimelinePoint& last = points[count - 1];
  if (tMs >= last.atMs) return last.level;
  uint8_t index = 0;
  while (index + 1 < count && points[index + 1].atMs <= tMs) index++;
  const LwTimelinePoint& a = points[index];
  const LwTimelinePoint& b = points[index + 1];
  if (b.atMs == a.atMs) return b.level;
  const int64_t delta = static_cast<int64_t>(b.level) - static_cast<int64_t>(a.level);
  const int64_t span = static_cast<int64_t>(b.atMs) - static_cast<int64_t>(a.atMs);
  const int64_t into = static_cast<int64_t>(tMs) - static_cast<int64_t>(a.atMs);
  return static_cast<uint8_t>(static_cast<int64_t>(a.level) + (delta * into) / span);
}

// ---- shuffle ---------------------------------------------------------------

// The order Moments play in for one pass of a shuffled timeline (timeline.js
// shuffleOrder): state = seed XOR (passIndex + 1) * passMultiplier, an LCG,
// Fisher-Yates from the end, and the first two swapped when the first equals
// the last of the pass before. `lastOfPreviousPass` is -1 on the first pass.
inline void lwTimelineShuffleOrder(uint8_t count, uint32_t passIndex, uint32_t seed,
                                   int16_t lastOfPreviousPass, uint8_t* order) {
  if (!order) return;
  for (uint8_t i = 0; i < count; i++) order[i] = i;
  uint32_t state = seed ^ static_cast<uint32_t>((passIndex + 1u) * LW_TIMELINE_SHUFFLE_PASS_MULTIPLIER);
  for (int16_t i = static_cast<int16_t>(count) - 1; i >= 1; i--) {
    state = state * LW_TIMELINE_SHUFFLE_MULTIPLIER + LW_TIMELINE_SHUFFLE_INCREMENT;
    const uint32_t j = (state >> LW_TIMELINE_SHUFFLE_SHIFT) % static_cast<uint32_t>(i + 1);
    const uint8_t swap = order[i];
    order[i] = order[j];
    order[j] = swap;
  }
  if (count > 1 && static_cast<int16_t>(order[0]) == lastOfPreviousPass) {
    const uint8_t swap = order[0];
    order[0] = order[1];
    order[1] = swap;
  }
}

// ---- Moments ---------------------------------------------------------------

// One Moment as the evaluator reads it. The card builds these from the
// playlist and the timeline tables whenever either changes.
struct LwTimelineMoment {
  uint32_t lengthMs = 30000;
  uint32_t fadeMs = 0;            // the fade as played (lwTimelinePlayedFadeMs)
  uint8_t fadeKind = LW_FADE_BLEND;
  uint8_t fadeDir = LW_WIPE_FORWARD;
  // Same value >= 0 on both sides of a join = "same comp": on the card, both
  // looks are zone-look looks on the same zone set.
  int16_t compKey = -1;
  uint8_t pointStart = 0;         // this Moment's points: points[pointStart ..+pointCount)
  uint8_t pointCount = 0;
  uint8_t cueStart = 0;           // this Moment's cues: cues[cueStart ..+cueCount), sorted by atMs
  uint8_t cueCount = 0;
  uint8_t speedStart = 0;         // this Moment's speed line: speed[speedStart ..+speedCount), sorted, no two at one time
  uint8_t speedCount = 0;
};

// One layer change. `zone` is the runtime zone index in the Moment's zone set.
struct LwTimelineCue {
  uint32_t atMs = 0;
  uint32_t fadeMs = 0;
  uint8_t zone = LW_TIMELINE_NO_ZONE;
  uint8_t kind = LW_FADE_BLEND;   // blend, wipe or dissolve
  uint8_t dir = LW_WIPE_FORWARD;
};

// How many of a Moment's layer changes (sorted by time) are due when its
// timer reads `localMs`, given `applied` of them already happened.
inline uint8_t lwTimelineCuesDue(const LwTimelineCue* cues, uint8_t count, uint8_t applied, uint32_t localMs) {
  while (applied < count && cues[applied].atMs <= localMs) applied++;
  return applied;
}

struct LwTimelineFade {
  uint32_t ms = 0;
  uint8_t kind = LW_FADE_BLEND;
  uint8_t dir = LW_WIPE_FORWARD;
};

// The Moment that was playing when this one began. `foreign` is a look picked
// outside the timeline (Carry on after a Stay on another look): it has no comp
// and no brightness line.
struct LwTimelineOutgoing {
  bool present = false;
  bool foreign = false;
  uint8_t index = 0;
  uint32_t localMs = 0;
  // The brightness level (5..100) the lights were at when this Moment began,
  // or -1 for the outgoing Moment's own line at localMs. Set on a skip, so a
  // skip during a fade moves on from the level the fade had reached.
  int16_t shownLevel = -1;
};

// What one zone ("layer") shows. A reference names the look a zone plays:
// cue == LW_TIMELINE_OWN_LOOK is Moment `moment`'s own zone look for that zone,
// any other value is an index into the cue table.
struct LwLayerRef {
  uint8_t moment = 0;
  uint8_t cue = LW_TIMELINE_OWN_LOOK;
};

struct LwTimelineLayerState {
  LwLayerRef target;
  LwLayerRef from;
  bool hasFrom = false;       // a `from` exists and differs from the target
  bool mixing = false;        // hasFrom and the amount has not reached 255
  uint8_t amount = 255;       // how much of the target, 0..255
  uint8_t transition = 0;     // 0 = the Moment's start, k = its k-th change (1-based)
  uint32_t atMs = 0;          // when the active transition began, in Moment time
  uint32_t fadeMs = 0;
  uint8_t kind = LW_FADE_BLEND;  // how the active transition spreads: blend, wipe or dissolve
  uint8_t dir = LW_WIPE_FORWARD;
};

inline const LwTimelinePoint* lwTimelineMomentPoints(const LwTimelineMoment& moment,
                                                     const LwTimelinePoint* points) {
  return points && moment.pointCount ? points + moment.pointStart : nullptr;
}

// The look a zone is heading for (or at) `localMs` into a Moment: the target of
// its latest change at or before then, ignoring how far through its mix.
inline LwLayerRef lwTimelineLayerTargetAt(const LwTimelineMoment* moments, const LwTimelineCue* cues,
                                          uint8_t moment, uint8_t zone, uint32_t localMs) {
  LwLayerRef target;
  target.moment = moment;
  const LwTimelineMoment& m = moments[moment];
  for (uint8_t i = 0; i < m.cueCount; i++) {
    const uint8_t index = static_cast<uint8_t>(m.cueStart + i);
    const LwTimelineCue& cue = cues[index];
    if (cue.zone != zone || cue.atMs > localMs) continue;
    target.cue = index;  // sorted by atMs: a later one at the same time wins
  }
  return target;
}

// One zone's state `localMs` into Moment `moment` (timeline.js layerStates):
//   1. the start: at 0, fade `startFadeMs`, from `startFrom` when `hasStartFrom`
//      (same comp blend), target the Moment's own look; a change at 0 replaces
//      that target instead of adding a transition.
//   2. each change for the zone: its own fade, from the target before it.
// The active transition is the latest at or before `localMs`. The start's
// amount runs on `startElapsedMs` (the card keeps a fade moving through a
// Stay; Studio passes localMs), a change's on localMs - at.
// `same(a, b)` answers whether two references play the same look.
// `startKind`/`startDir`: how the start spreads (the Moment's fade as played,
// through lwTimelineMixKind); a change at 0 is part of the start and takes it.
template <class Same>
inline LwTimelineLayerState lwTimelineLayerState(const LwTimelineMoment* moments, const LwTimelineCue* cues,
                                                 uint8_t moment, uint8_t zone, uint32_t localMs,
                                                 uint32_t startFadeMs, uint32_t startElapsedMs,
                                                 bool hasStartFrom, LwLayerRef startFrom, Same same,
                                                 uint8_t startKind = LW_FADE_BLEND,
                                                 uint8_t startDir = LW_WIPE_FORWARD) {
  LwTimelineLayerState state;
  state.target.moment = moment;
  state.target.cue = LW_TIMELINE_OWN_LOOK;
  state.from = startFrom;
  bool fromExists = hasStartFrom;
  state.fadeMs = startFadeMs;
  state.atMs = 0;
  state.transition = 0;
  state.kind = lwTimelineMixKind(startKind);
  state.dir = startDir;  // as carried; only a wipe reads it
  LwLayerRef previousTarget = state.target;
  const LwTimelineMoment& m = moments[moment];
  uint8_t ordinal = 0;
  for (uint8_t i = 0; i < m.cueCount; i++) {
    const uint8_t index = static_cast<uint8_t>(m.cueStart + i);
    const LwTimelineCue& cue = cues[index];
    if (cue.zone != zone) continue;
    LwLayerRef target;
    target.moment = moment;
    target.cue = index;
    if (cue.atMs == 0) {
      // Part of the start: the start's target changes, nothing is added.
      if (state.transition == 0) state.target = target;
      previousTarget = target;
      continue;
    }
    ordinal++;
    if (cue.atMs <= localMs) {
      state.from = previousTarget;
      fromExists = true;
      state.target = target;
      state.atMs = cue.atMs;
      state.fadeMs = cue.fadeMs;
      state.transition = ordinal;
      state.kind = lwTimelineMixKind(cue.kind);
      state.dir = cue.dir;
    }
    previousTarget = target;
  }
  const uint32_t elapsed = state.transition == 0 ? startElapsedMs : localMs - state.atMs;
  const uint8_t amount = lwTimelineEase8(elapsed, state.fadeMs);
  state.hasFrom = fromExists && !same(state.from, state.target);
  state.mixing = state.hasFrom && amount < 255;
  state.amount = state.mixing ? amount : 255;
  return state;
}

struct LwTimelineState {
  uint8_t index = 0;
  uint32_t localMs = 0;
  int16_t outgoingIndex = -1;
  uint32_t outgoingLocalMs = 0;
  uint8_t mode = LW_TIMELINE_STEADY;
  bool showingOut = false;      // dark, first half: the outgoing look plays
  uint8_t pictureAmount = 255;  // held mode: how much of the incoming picture
  uint8_t darkScale = 255;      // how much of the showing look is let through
  bool sameComp = false;
  bool useFrom = false;         // layer starts mix from the outgoing targets
  uint8_t brightnessLevel = 100;
  uint32_t fadeMs = 0;          // the fade as played
  uint8_t fadeKind = LW_FADE_BLEND;
  uint8_t fadeDir = LW_WIPE_FORWARD;  // a wipe's direction (forward for anything the card decoded that is not a wipe)
  bool fading = false;
};

// The state of Moment `index` (timeline.js momentState). `localMs` is the
// Moment's timer (layer changes, the brightness line); `fadeElapsedMs` is how
// long ago it began, which drives its fade. They are equal unless the owner
// pressed Stay during the fade: the timer stops, the fade finishes.
// `override` (may be null) replaces the Moment's own fade, as for a goto.
inline LwTimelineState lwTimelineMomentState(const LwTimelineMoment* moments, const LwTimelinePoint* points,
                                             uint8_t index, uint32_t localMs, uint32_t fadeElapsedMs,
                                             const LwTimelineOutgoing& outgoing, const LwTimelineFade* override) {
  const LwTimelineMoment& moment = moments[index];
  LwTimelineState state;
  state.index = index;
  state.localMs = localMs;
  const bool hasOut = outgoing.present;
  const bool momentOut = hasOut && !outgoing.foreign;
  state.outgoingIndex = momentOut ? static_cast<int16_t>(outgoing.index) : -1;
  state.outgoingLocalMs = momentOut ? outgoing.localMs : 0;
  if (override) {
    state.fadeKind = override->kind;
    state.fadeDir = override->dir;
    state.fadeMs = lwTimelinePlayedFadeMs(override->ms, override->kind, moment.lengthMs);
  } else {
    state.fadeKind = moment.fadeKind;
    state.fadeDir = moment.fadeDir;
    state.fadeMs = moment.fadeMs;
  }
  // The direction is reported as the Moment carries it (the card's decode
  // keeps one only for a wipe); only a wipe ever reads it.
  const LwTimelineMoment* out = momentOut ? &moments[outgoing.index] : nullptr;
  state.sameComp = out && out->compKey >= 0 && out->compKey == moment.compKey;
  state.fading = hasOut && state.fadeMs > 0 && fadeElapsedMs < state.fadeMs && state.fadeKind != LW_FADE_CUT;
  bool darkFirstHalf = false;
  if (state.fading && lwTimelineFadeMixes(state.fadeKind)) {
    // Blend, Wipe and Dissolve: the same mix; only how it spreads differs.
    if (state.sameComp) {
      state.mode = LW_TIMELINE_LAYERS;
      state.useFrom = true;
    } else {
      state.mode = LW_TIMELINE_HELD;
      state.pictureAmount = lwTimelineEase8(fadeElapsedMs, state.fadeMs);
    }
  } else if (state.fading && state.fadeKind == LW_FADE_DARK) {
    state.mode = LW_TIMELINE_DARK;
    if (2ull * fadeElapsedMs < state.fadeMs) {
      darkFirstHalf = true;
      state.showingOut = true;
      state.outgoingLocalMs = momentOut ? outgoing.localMs + fadeElapsedMs : 0;
      const uint64_t p = (static_cast<uint64_t>(fadeElapsedMs) * 510u) / state.fadeMs;
      state.darkScale = static_cast<uint8_t>(255 - lwTimelineEaseStep(p > 255 ? 255 : static_cast<int32_t>(p)));
    } else {
      const uint64_t p = ((2ull * fadeElapsedMs - state.fadeMs) * 255u) / state.fadeMs;
      state.darkScale = lwTimelineEaseStep(p > 255 ? 255 : static_cast<int32_t>(p));
    }
  }
  // Brightness: the Moment's own line, and across its fade a move from the
  // outgoing Moment's level (a foreign look has none: 100).
  const uint8_t own = lwTimelineBrightnessLevelAt(lwTimelineMomentPoints(moment, points), moment.pointCount, localMs);
  state.brightnessLevel = own;
  if (hasOut) {
    const uint8_t outLevel = outgoing.shownLevel >= 0 ? static_cast<uint8_t>(outgoing.shownLevel)
        : out ? lwTimelineBrightnessLevelAt(lwTimelineMomentPoints(*out, points), out->pointCount, outgoing.localMs)
        : 100;
    if (state.fadeKind == LW_FADE_CUT || fadeElapsedMs >= state.fadeMs) {
      state.brightnessLevel = own;
    } else if (state.fadeKind == LW_FADE_DARK) {
      state.brightnessLevel = darkFirstHalf ? outLevel : own;
    } else {
      const uint8_t e = lwTimelineEase8(fadeElapsedMs, state.fadeMs);
      const int32_t delta = static_cast<int32_t>(own) - static_cast<int32_t>(outLevel);
      state.brightnessLevel = static_cast<uint8_t>(static_cast<int32_t>(outLevel) + (delta * e) / 255);
    }
  }
  return state;
}

// ---- speed line ----------------------------------------------------------------
//
// A Moment's patterns run on pattern time. With points {atMs, rate} (rate a
// percent, 25..400, sorted by atMs, no two at one time):
//   rate(t)   the straight line between the points either side, held flat
//             before the first and after the last, 100 with no points
//   warped(t) the sum of the stretches up to t:
//             a flat stretch of d ms at rate r (before the first point, after
//               the last) adds floor(d * r / 100);
//             a completed piece (t0, r0) -> (t1, r1) adds
//               floor((t1 - t0) * (r0 + r1) / 200);
//             the partial piece from t0 to t, x = t - t0, L = t1 - t0, adds
//               floor(x * (2 * r0 * L + (r1 - r0) * x) / (200 * L)),
//               the exact integral of the line, floored; at x = L it equals
//               the completed piece, so warped never decreases.
// warped(t) = t with no points. 64-bit intermediates: x * 2 * r0 * L reaches
// about 1e16 on a 3600 s Moment, and a 3600 s Moment at 400% is 14,400,000 ms
// of pattern time. Points lie within the Moment (validation refuses `at` past
// its length), so x <= L <= 3,600,000 and nothing overflows 64 bits.

struct LwTimelineSpeedPoint {
  uint32_t atMs = 0;
  uint16_t rate = 100;
  // Which Moment this point belongs to (an index into the card's timeline id
  // table; the functions below never read it).
  uint8_t owner = 0;
};

inline uint16_t lwTimelineRateAt(const LwTimelineSpeedPoint* points, uint8_t count, uint32_t tMs) {
  if (!points || count == 0) return 100;
  if (tMs <= points[0].atMs) return points[0].rate;
  const LwTimelineSpeedPoint& last = points[count - 1];
  if (tMs >= last.atMs) return last.rate;
  uint8_t index = 0;
  while (index + 1 < count && points[index + 1].atMs <= tMs) index++;
  const LwTimelineSpeedPoint& a = points[index];
  const LwTimelineSpeedPoint& b = points[index + 1];
  if (b.atMs == a.atMs) return b.rate;
  const int64_t delta = static_cast<int64_t>(b.rate) - static_cast<int64_t>(a.rate);
  const int64_t span = static_cast<int64_t>(b.atMs) - static_cast<int64_t>(a.atMs);
  const int64_t into = static_cast<int64_t>(tMs) - static_cast<int64_t>(a.atMs);
  return static_cast<uint16_t>(static_cast<int64_t>(a.rate) + (delta * into) / span);
}

// One pass over the points. Two points at one time cannot reach here after
// validation (the later wins); a zero-length piece is skipped regardless.
inline uint32_t lwTimelineWarpedMs(const LwTimelineSpeedPoint* points, uint8_t count, uint32_t tMs) {
  if (!points || count == 0) return tMs;
  const LwTimelineSpeedPoint& first = points[0];
  if (tMs <= first.atMs) return static_cast<uint32_t>((static_cast<uint64_t>(tMs) * first.rate) / 100u);
  uint64_t total = (static_cast<uint64_t>(first.atMs) * first.rate) / 100u;
  for (uint8_t j = 0; j + 1 < count; j++) {
    const LwTimelineSpeedPoint& a = points[j];
    const LwTimelineSpeedPoint& b = points[j + 1];
    if (b.atMs <= a.atMs) continue;
    const uint64_t span = static_cast<uint64_t>(b.atMs - a.atMs);
    if (tMs >= b.atMs) {
      total += (span * (static_cast<uint64_t>(a.rate) + b.rate)) / 200u;
      continue;
    }
    // The partial piece. r0 * (2L - x) + r1 * x >= 0 since x <= L, so the
    // unsigned division is the floor.
    const uint64_t x = static_cast<uint64_t>(tMs - a.atMs);
    const uint64_t inner = static_cast<uint64_t>(a.rate) * (2u * span - x) + static_cast<uint64_t>(b.rate) * x;
    total += (x * inner) / (200u * span);
    return total > UINT32_MAX ? UINT32_MAX : static_cast<uint32_t>(total);
  }
  const LwTimelineSpeedPoint& last = points[count - 1];
  total += (static_cast<uint64_t>(tMs - last.atMs) * last.rate) / 100u;
  return total > UINT32_MAX ? UINT32_MAX : static_cast<uint32_t>(total);
}

inline const LwTimelineSpeedPoint* lwTimelineMomentSpeed(const LwTimelineMoment& moment,
                                                         const LwTimelineSpeedPoint* speed) {
  return speed && moment.speedCount ? speed + moment.speedStart : nullptr;
}

// ---- the player --------------------------------------------------------------
//
// A pure state machine driven by the caller's clock. It knows the play order,
// which Moment plays, how long it has played, whether its timer is stopped
// (Stay) and what it began from. main.cpp asks it; it never touches a light.

struct LwTimelinePlayer {
  uint8_t count = 0;
  uint8_t end = LW_TIMELINE_END_REPEAT;
  uint32_t seed = LW_TIMELINE_SHUFFLE_SEED;
  uint8_t order[LW_TIMELINE_MAX_MOMENTS] = {};
  uint32_t pass = 0;
  uint8_t position = 0;
  bool started = false;
  bool running = false;           // the Moment's timer runs (false = Stay)
  bool finished = false;          // end: hold, and the last Moment reached its end
  uint32_t timerStartedAtMs = 0;  // caller time at which the timer read 0 (while running)
  uint32_t stoppedElapsedMs = 0;  // the timer while stopped
  uint32_t fadeStartedAtMs = 0;   // caller time at which this Moment began (drives its fade)
  LwTimelineOutgoing outgoing;
  bool hasFadeOverride = false;
  LwTimelineFade fadeOverride;
  uint32_t generation = 0;        // +1 every time a Moment begins
};

inline uint8_t lwTimelineCurrent(const LwTimelinePlayer& player) {
  return player.count ? player.order[player.position < player.count ? player.position : 0] : 0;
}

inline uint32_t lwTimelineElapsed(const LwTimelinePlayer& player, const LwTimelineMoment* moments, uint32_t nowMs) {
  if (!player.started || player.count == 0) return 0;
  if (player.finished) return moments[lwTimelineCurrent(player)].lengthMs;
  if (!player.running) return player.stoppedElapsedMs;
  return nowMs - player.timerStartedAtMs;
}

inline uint32_t lwTimelineFadeElapsed(const LwTimelinePlayer& player, uint32_t nowMs) {
  return player.started ? nowMs - player.fadeStartedAtMs : 0;
}

// A fresh player for `count` Moments (none playing yet).
inline void lwTimelineReset(LwTimelinePlayer& player, uint8_t count, uint8_t end,
                            uint32_t seed = LW_TIMELINE_SHUFFLE_SEED) {
  player.count = count > LW_TIMELINE_MAX_MOMENTS ? LW_TIMELINE_MAX_MOMENTS : count;
  player.end = end;
  player.seed = seed;
  player.pass = 0;
  player.position = 0;
  player.started = false;
  player.running = false;
  player.finished = false;
  player.timerStartedAtMs = 0;
  player.stoppedElapsedMs = 0;
  player.fadeStartedAtMs = 0;
  player.outgoing = LwTimelineOutgoing{};
  player.hasFadeOverride = false;
  player.fadeOverride = LwTimelineFade{};
  if (end == LW_TIMELINE_END_SHUFFLE) {
    lwTimelineShuffleOrder(player.count, 0, seed, -1, player.order);
  } else {
    for (uint8_t i = 0; i < player.count; i++) player.order[i] = i;
  }
}

inline void lwTimelineBegin(LwTimelinePlayer& player, uint8_t position, uint32_t beganAtMs, bool running) {
  player.position = position < player.count ? position : 0;
  player.started = true;
  player.finished = false;
  player.running = running;
  player.timerStartedAtMs = beganAtMs;
  player.stoppedElapsedMs = 0;
  player.fadeStartedAtMs = beganAtMs;
  player.generation++;
}

// The very first start: Moment at `position`, nothing to fade from.
inline void lwTimelineStart(LwTimelinePlayer& player, uint8_t position, uint32_t nowMs) {
  if (player.count == 0) return;
  player.outgoing = LwTimelineOutgoing{};
  player.hasFadeOverride = false;
  lwTimelineBegin(player, position, nowMs, true);
}

// Going to a Moment (phone, card button, Studio): from its beginning, with
// whatever was playing as the outgoing Moment and a 1000 ms blend. The timer
// keeps its running state; a player that never started starts running.
// `foreignOutgoing`: what is showing is a look picked outside the timeline.
// `shownLevel`: the brightness level the lights are at now (-1: unknown).
inline void lwTimelineGoto(LwTimelinePlayer& player, const LwTimelineMoment* moments, uint8_t position,
                           uint32_t nowMs, bool foreignOutgoing = false, int16_t shownLevel = -1) {
  if (player.count == 0) return;
  const bool wasStarted = player.started;
  LwTimelineOutgoing out;
  if (foreignOutgoing) {
    out.present = true;
    out.foreign = true;
  } else if (wasStarted) {
    out.present = true;
    out.index = lwTimelineCurrent(player);
    out.localMs = lwTimelineElapsed(player, moments, nowMs);
  }
  out.shownLevel = shownLevel;
  player.outgoing = out;
  player.hasFadeOverride = true;
  player.fadeOverride.ms = LW_TIMELINE_GOTO_FADE_MS;
  player.fadeOverride.kind = LW_FADE_BLEND;
  player.fadeOverride.dir = LW_WIPE_FORWARD;
  lwTimelineBegin(player, position, nowMs, wasStarted ? player.running || player.finished : true);
}

// The position after the current one, starting a new pass (a new shuffle
// order) past the end. Used by Next and by the timer.
inline uint8_t lwTimelineAdvancePosition(LwTimelinePlayer& player) {
  if (player.position + 1 < player.count) return static_cast<uint8_t>(player.position + 1);
  player.pass++;
  if (player.end == LW_TIMELINE_END_SHUFFLE) {
    const int16_t last = player.order[player.count - 1];
    lwTimelineShuffleOrder(player.count, player.pass, player.seed, last, player.order);
  }
  return 0;
}

inline void lwTimelineNext(LwTimelinePlayer& player, const LwTimelineMoment* moments, uint32_t nowMs,
                           bool foreignOutgoing = false, int16_t shownLevel = -1) {
  if (player.count == 0) return;
  if (!player.started) {
    lwTimelineGoto(player, moments, 0, nowMs, foreignOutgoing, shownLevel);
    return;
  }
  // The outgoing Moment is read before the order may change for a new pass.
  LwTimelineOutgoing out;
  out.present = true;
  out.foreign = foreignOutgoing;
  out.index = lwTimelineCurrent(player);
  out.localMs = lwTimelineElapsed(player, moments, nowMs);
  out.shownLevel = shownLevel;
  const uint8_t position = lwTimelineAdvancePosition(player);
  lwTimelineGoto(player, moments, position, nowMs, foreignOutgoing, shownLevel);
  if (!foreignOutgoing) player.outgoing = out;
}

inline void lwTimelinePrevious(LwTimelinePlayer& player, const LwTimelineMoment* moments, uint32_t nowMs,
                               bool foreignOutgoing = false, int16_t shownLevel = -1) {
  if (player.count == 0) return;
  const uint8_t position = player.started
      ? static_cast<uint8_t>(player.position == 0 ? player.count - 1 : player.position - 1)
      : 0;
  lwTimelineGoto(player, moments, position, nowMs, foreignOutgoing, shownLevel);
}

// Stay: the timer stops and nothing else does.
inline void lwTimelineStay(LwTimelinePlayer& player, const LwTimelineMoment* moments, uint32_t nowMs) {
  if (!player.started || !player.running || player.finished) return;
  player.stoppedElapsedMs = lwTimelineElapsed(player, moments, nowMs);
  player.running = false;
}

// Carry on: the timer restarts where it stopped.
inline void lwTimelineCarryOn(LwTimelinePlayer& player, uint32_t nowMs) {
  if (!player.started || player.running || player.finished) return;
  player.timerStartedAtMs = nowMs - player.stoppedElapsedMs;
  player.running = true;
}

// Advances past every Moment whose length has run out by `nowMs`, honouring
// `end`. Each next Moment begins exactly when the one before ended (not when
// this was called), so a late call keeps the schedule. Returns true when a
// new Moment began. Bounded: a call after a very long stall moves at most
// LW_TIMELINE_MAX_CATCH_UP Moments and then starts the current one afresh at
// `nowMs` (every Moment lasts at least a second, so that is minutes behind).
inline bool lwTimelineTick(LwTimelinePlayer& player, const LwTimelineMoment* moments, uint32_t nowMs) {
  if (!player.started || !player.running || player.finished || player.count == 0) return false;
  bool changed = false;
  uint16_t steps = 0;
  while (true) {
    const uint8_t current = lwTimelineCurrent(player);
    const uint32_t length = moments[current].lengthMs;
    if (nowMs - player.timerStartedAtMs < length) break;
    if (player.end == LW_TIMELINE_END_HOLD && player.position + 1 >= player.count) {
      player.finished = true;
      player.stoppedElapsedMs = length;
      break;
    }
    if (++steps > LW_TIMELINE_MAX_CATCH_UP) {
      player.timerStartedAtMs = nowMs;
      player.fadeStartedAtMs = nowMs;
      break;
    }
    LwTimelineOutgoing out;
    out.present = true;
    out.index = current;
    out.localMs = length;
    const uint32_t beganAt = player.timerStartedAtMs + length;
    const uint8_t position = lwTimelineAdvancePosition(player);
    player.outgoing = out;
    player.hasFadeOverride = false;
    lwTimelineBegin(player, position, beganAt, true);
    changed = true;
  }
  return changed;
}

// The state the player is in at `nowMs`.
inline LwTimelineState lwTimelinePlayerState(const LwTimelinePlayer& player, const LwTimelineMoment* moments,
                                             const LwTimelinePoint* points, uint32_t nowMs) {
  const uint8_t index = lwTimelineCurrent(player);
  return lwTimelineMomentState(moments, points, index, lwTimelineElapsed(player, moments, nowMs),
                               lwTimelineFadeElapsed(player, nowMs), player.outgoing,
                               player.hasFadeOverride ? &player.fadeOverride : nullptr);
}

// ---- pattern time on the card --------------------------------------------------
//
// The zone animation clocks run on one pattern clock. Each frame it moves by
// what this returns: warped(now) - warped(before) of the Moment playing, so
// the sum over a Moment is exactly warped(length) and nothing drifts. Where
// the Moment's timer does not move the patterns still do, at the rate the
// timer stopped on:
//   Stay, or a hold that ended   wall time * rate(timer) / 100
//   a dark fade's first half     the outgoing look keeps playing at the rate
//                                it ended on until the swap at the bottom
// A new Moment (or a goto) starts its own warped time at 0; the frame it
// begins in adds the rest of the outgoing Moment up to where it was left.
// Rate-scaled steps carry their hundredths, so they do not drift either.

struct LwTimelinePatternTime {
  bool valid = false;
  uint32_t generation = 0;
  uint8_t index = 0;
  uint32_t localMs = 0;     // the Moment time accounted up to
  uint32_t warpedMs = 0;    // warped(localMs)
  bool holding = false;     // a dark fade's first half: the outgoing look plays on
  uint16_t holdRate = 100;
  uint32_t remainder = 0;   // carried by wall * rate / 100 steps, 0..99
  uint16_t rate = 100;      // what the patterns move at now (status)
};

// The move of warped time from `from` to `to`. warped() never decreases, so
// this is never negative; the clamp at 0 is only a guard.
inline uint64_t lwTimelineWarpedStep(uint32_t from, uint32_t to) {
  return to < from ? 0 : to - from;
}

inline uint32_t lwTimelineScaledStep(LwTimelinePatternTime& pt, uint32_t wallMs, uint16_t rate) {
  const uint64_t scaled = static_cast<uint64_t>(wallMs) * rate + pt.remainder;
  pt.remainder = static_cast<uint32_t>(scaled % 100u);
  return static_cast<uint32_t>(scaled / 100u);
}

// The pattern time to add for a frame `wallDeltaMs` long that ends at `nowMs`,
// after the player was ticked. `holdingOutgoing`: the lights still show the
// outgoing Moment (a dark fade before its swap).
inline uint32_t lwTimelinePatternStep(LwTimelinePatternTime& pt, const LwTimelinePlayer& player,
                                      const LwTimelineMoment* moments, const LwTimelineSpeedPoint* speed,
                                      uint32_t nowMs, uint32_t wallDeltaMs, bool holdingOutgoing) {
  if (!player.started || player.count == 0) {
    pt.valid = false;
    pt.rate = 100;
    return wallDeltaMs;
  }
  const uint8_t index = lwTimelineCurrent(player);
  const LwTimelineMoment& moment = moments[index];
  const LwTimelineSpeedPoint* points = lwTimelineMomentSpeed(moment, speed);
  const uint8_t count = moment.speedCount;
  const uint32_t local = lwTimelineElapsed(player, moments, nowMs);
  const uint32_t warpedLocal = lwTimelineWarpedMs(points, count, local);
  const uint16_t rateLocal = lwTimelineRateAt(points, count, local);
  uint64_t step = 0;
  if (!pt.valid) {
    // Pattern time was on wall time until now (nothing played, or a look was
    // picked by hand): carry on from here at the rate the timer reads.
    pt.valid = true;
    pt.generation = player.generation;
    pt.index = index;
    pt.holding = false;
    pt.holdRate = 100;
    pt.remainder = 0;
    step = lwTimelineScaledStep(pt, wallDeltaMs, rateLocal);
  } else if (pt.generation != player.generation) {
    // The part of this frame before the Moment began, then the part after.
    const uint32_t frameStart = nowMs - wallDeltaMs;
    uint32_t before = player.fadeStartedAtMs - frameStart;
    if (before > wallDeltaMs) before = 0;  // began before this frame (or a foreign start)
    const uint32_t after = wallDeltaMs - before;
    {
      const LwTimelineOutgoing& out = player.outgoing;
      const LwTimelineMoment& was = moments[pt.index];
      const LwTimelineSpeedPoint* wasPoints = lwTimelineMomentSpeed(was, speed);
      if (pt.holding) {
        step += lwTimelineScaledStep(pt, before, pt.holdRate);
      } else if (out.present && !out.foreign && out.index == pt.index && out.localMs > pt.localMs) {
        step += lwTimelineWarpedStep(pt.warpedMs, lwTimelineWarpedMs(wasPoints, was.speedCount, out.localMs));
      } else {
        step += lwTimelineScaledStep(pt, before, lwTimelineRateAt(wasPoints, was.speedCount, pt.localMs));
      }
    }
    // Under a dark fade the outgoing Moment plays on at the rate it ended on;
    // a look picked outside the timeline has no line (100).
    uint16_t outRate = 100;
    const LwTimelineOutgoing& out = player.outgoing;
    if (out.present && !out.foreign && out.index < player.count) {
      const LwTimelineMoment& from = moments[out.index];
      outRate = lwTimelineRateAt(lwTimelineMomentSpeed(from, speed), from.speedCount, out.localMs);
    }
    pt.generation = player.generation;
    pt.index = index;
    pt.holding = holdingOutgoing;
    pt.holdRate = outRate;
    if (holdingOutgoing) {
      step += lwTimelineScaledStep(pt, after, outRate);
    } else if (local > 0 && player.running) {
      step += warpedLocal;
    } else {
      step += lwTimelineScaledStep(pt, after, rateLocal);
    }
  } else if (pt.holding) {
    // Still the outgoing look, or the swap at the bottom happened this frame:
    // the incoming Moment's warped time is counted from here on.
    step = lwTimelineScaledStep(pt, wallDeltaMs, pt.holdRate);
    pt.holding = holdingOutgoing;
  } else if (local > pt.localMs) {
    step = lwTimelineWarpedStep(pt.warpedMs, warpedLocal);
  } else {
    // Stay, or the last Moment of a hold reached its end.
    step = lwTimelineScaledStep(pt, wallDeltaMs, rateLocal);
  }
  pt.localMs = local;
  pt.warpedMs = warpedLocal;
  pt.rate = pt.holding ? pt.holdRate : rateLocal;
  return step > UINT32_MAX ? UINT32_MAX : static_cast<uint32_t>(step);
}

// ---- layer mixes on the card --------------------------------------------------
//
// Same comp: each runtime zone ("layer") whose look changes mixes on its own,
// from a still copy of what it showed (its kept picture) into what it draws
// now. One mix per zone; LW_TIMELINE_MAX_LAYERS == LW_MAX_ZONES (main.cpp
// static_asserts it). The pixel bytes live in the caller's frame buffers;
// `ranges(zone, fn)` calls fn(firstPixel, pixelCount) for every pixel range
// the zone draws (its mirror copies included). Three bytes a pixel.

constexpr uint8_t LW_TIMELINE_MAX_LAYERS = 32;

struct LwTimelineLayerMixes {
  uint32_t mask = 0;  // one bit per zone with a mix running
  uint32_t startedAtMs[LW_TIMELINE_MAX_LAYERS] = {};
  uint32_t fadeMs[LW_TIMELINE_MAX_LAYERS] = {};
  uint8_t kind[LW_TIMELINE_MAX_LAYERS] = {};  // blend, wipe or dissolve
  uint8_t dir[LW_TIMELINE_MAX_LAYERS] = {};
  // What the lights last showed, so a picture is only ever kept from that
  // (lwTimelineSettleLayers). A Moment change draws the new look onto the
  // canvas at once, unmixed, and the next frame may be 36 ms away.
  uint32_t unshown = 0;      // mixes begun since the last frame: none of them has shown yet
  uint32_t shownAtMs = 0;    // when the last frame was mixed (it went out straight after)
  bool canvasDrawn = false;  // the caller drew on the canvas since then: the mixes are not on it
};

// How much of what the zone draws now shows (255 = all of it, no mix).
inline uint8_t lwTimelineLayerMixAmount(const LwTimelineLayerMixes& mixes, uint8_t zone, uint32_t nowMs) {
  if (zone >= LW_TIMELINE_MAX_LAYERS || !(mixes.mask & (1u << zone))) return 255;
  return lwTimelineEase8(nowMs - mixes.startedAtMs[zone], mixes.fadeMs[zone]);
}

// Starts (or restarts) zone `zone`'s mix; no fade ends it at once.
inline void lwTimelineLayerMixBegin(LwTimelineLayerMixes& mixes, uint8_t zone, uint32_t startedAtMs, uint32_t fadeMs,
                                    uint8_t kind = LW_FADE_BLEND, uint8_t dir = LW_WIPE_FORWARD) {
  if (zone >= LW_TIMELINE_MAX_LAYERS) return;
  if (fadeMs == 0) {
    mixes.mask &= ~(1u << zone);
    return;
  }
  mixes.startedAtMs[zone] = startedAtMs;
  mixes.fadeMs[zone] = fadeMs;
  mixes.kind[zone] = lwTimelineMixKind(kind);
  mixes.dir[zone] = mixes.kind[zone] == LW_FADE_WIPE ? dir : static_cast<uint8_t>(LW_WIPE_FORWARD);
  mixes.mask |= (1u << zone);
  mixes.unshown |= (1u << zone);
}

// A frame was mixed and goes out now: every running mix has shown, and the
// canvas holds what the lights show. lwTimelineApplyLayerMixes calls this;
// a caller that sends a frame without it (no mix running) calls it itself.
inline void lwTimelineLayersShown(LwTimelineLayerMixes& mixes, uint32_t nowMs) {
  mixes.unshown = 0;
  mixes.shownAtMs = nowMs;
  mixes.canvasDrawn = false;
}

// The zones whose running mix spreads per light (wipe or dissolve).
inline uint32_t lwTimelineSweepMask(const LwTimelineLayerMixes& mixes) {
  uint32_t sweeps = 0;
  for (uint8_t z = 0; z < LW_TIMELINE_MAX_LAYERS; z++) {
    if ((mixes.mask & (1u << z)) && mixes.kind[z] != LW_FADE_BLEND) sweeps |= (1u << z);
  }
  return sweeps;
}

// Copies what zone `zone` shows now on `live` into `kept`.
template <class Ranges>
inline void lwTimelineKeepLayer(uint8_t zone, const uint8_t* live, uint8_t* kept, Ranges ranges) {
  ranges(zone, [&](uint32_t start, uint32_t count) {
    std::memcpy(kept + 3u * start, live + 3u * start, 3u * static_cast<size_t>(count));
  });
}

// Zone `z`'s mix at `amount`, in place on `live`, as lwTimelineApplyLayerMixes
// below describes.
template <class Ranges, class Line>
inline void lwTimelineMixLayer(const LwTimelineLayerMixes& mixes, uint8_t z, uint8_t amount, uint8_t* live,
                               const uint8_t* kept, Ranges ranges, Line line) {
  if (amount >= 255) return;
  if (mixes.kind[z] == LW_FADE_BLEND) {
    ranges(z, [&](uint32_t start, uint32_t count) {
      lwTimelineMixBytes(live + 3u * start, kept + 3u * start, 3u * static_cast<size_t>(count), amount);
    });
    return;
  }
  uint32_t n = 0;
  line(z, [&](uint32_t, uint32_t count) { n += count; });
  uint32_t first = 0;
  const uint8_t kind = mixes.kind[z];
  const uint8_t dir = mixes.dir[z];
  line(z, [&](uint32_t start, uint32_t count) {
    lwTimelineSweepMixRun(live + 3u * start, kept + 3u * start, count, kind, dir, amount, first, n);
    first += count;
  });
}

// After a render, before the frame goes out: each mixing zone moves from its
// kept picture toward what was just drawn, in place on `live`. A finished
// mix is dropped.
// A blend mixes every pixel `ranges` names (the zone and its mirror copies)
// by one amount. A wipe or dissolve mixes light by light along `line`: the
// zone's own ranges in listed order, its lights counted 0..n-1 across them.
// Its mirror copies are not mixed here; the caller copies them again from
// the mixed source, so a copy shows what its source light shows.
template <class Ranges, class Line>
inline void lwTimelineApplyLayerMixes(LwTimelineLayerMixes& mixes, uint8_t zoneCount, uint32_t nowMs,
                                      uint8_t* live, const uint8_t* kept, Ranges ranges, Line line) {
  for (uint8_t z = 0; z < LW_TIMELINE_MAX_LAYERS; z++) {
    if (!(mixes.mask & (1u << z))) continue;
    const uint8_t amount = lwTimelineLayerMixAmount(mixes, z, nowMs);
    if (amount >= 255 || z >= zoneCount) {
      mixes.mask &= ~(1u << z);
      continue;
    }
    lwTimelineMixLayer(mixes, z, amount, live, kept, ranges, line);
  }
  lwTimelineLayersShown(mixes, nowMs);
}

template <class Ranges>
inline void lwTimelineApplyLayerMixes(LwTimelineLayerMixes& mixes, uint8_t zoneCount, uint32_t nowMs,
                                      uint8_t* live, const uint8_t* kept, Ranges ranges) {
  lwTimelineApplyLayerMixes(mixes, zoneCount, nowMs, live, kept, ranges, ranges);
}

// Before a picture is kept from the canvas: if a look was drawn on it since
// the last frame (a Moment change draws its first frame at once, and the next
// frame may be 36 ms away), every running mix is put back on it as the lights
// showed it. A mix begun since that frame has shown nothing, so its zone
// shows its kept picture again; an older one is mixed at the amount it went
// out with. Afterwards the canvas holds what the lights show, so a second
// change before the next frame starts from there and never jumps. Returns
// true when it changed the canvas (a wipe or dissolve mixed only each zone's
// own line: the caller copies those zones' mirrors again, as after a frame).
// Nothing is drawn and no frame is counted; the canvas stays settled until
// the caller draws again.
template <class Ranges, class Line>
inline bool lwTimelineSettleLayers(LwTimelineLayerMixes& mixes, uint8_t zoneCount, uint8_t* live,
                                   const uint8_t* kept, Ranges ranges, Line line) {
  if (!mixes.canvasDrawn) return false;
  mixes.canvasDrawn = false;
  bool changed = false;
  for (uint8_t z = 0; z < LW_TIMELINE_MAX_LAYERS && z < zoneCount; z++) {
    if (!(mixes.mask & (1u << z))) continue;
    const uint8_t amount = (mixes.unshown & (1u << z)) ? 0 : lwTimelineLayerMixAmount(mixes, z, mixes.shownAtMs);
    if (amount >= 255) continue;
    lwTimelineMixLayer(mixes, z, amount, live, kept, ranges, line);
    changed = true;
  }
  return changed;
}

template <class Ranges>
inline bool lwTimelineSettleLayers(LwTimelineLayerMixes& mixes, uint8_t zoneCount, uint8_t* live,
                                   const uint8_t* kept, Ranges ranges) {
  return lwTimelineSettleLayers(mixes, zoneCount, live, kept, ranges, ranges);
}

// A Moment change on the same comp, layer by layer:
//   remember(zone)  notes the zone's look before the change
//   select()        starts the new look (it draws over `live`)
//   changed(zone)   whether the zone's look differs from what remember() saw
// Before select(), every zone's picture as the lights show it is kept: `live`
// holds every running mix as it was last shown (the caller settles it first
// with lwTimelineSettleLayers when it drew since the last frame). A zone
// mixes from that copy when its look changed, and also when a mix of its own was still running,
// so a mix cut short by a second change starts from the picture it had
// reached, never from where the old mix began. Other zones keep drawing.
// Every mix started here spreads as `kind`/`dir` (the Moment's fade as played).
template <class Ranges, class Remember, class Select, class Changed>
inline void lwTimelineSwapLayers(LwTimelineLayerMixes& mixes, uint8_t zoneCount, uint32_t nowMs,
                                 uint32_t startedAtMs, uint32_t fadeMs, const uint8_t* live, uint8_t* kept,
                                 Ranges ranges, Remember remember, Select select, Changed changed,
                                 uint8_t kind = LW_FADE_BLEND, uint8_t dir = LW_WIPE_FORWARD) {
  uint32_t wasMixing = 0;
  for (uint8_t z = 0; z < zoneCount && z < LW_TIMELINE_MAX_LAYERS; z++) {
    remember(z);
    if (lwTimelineLayerMixAmount(mixes, z, nowMs) < 255) wasMixing |= (1u << z);
    lwTimelineKeepLayer(z, live, kept, ranges);
  }
  select();
  mixes.mask = 0;
  for (uint8_t z = 0; z < zoneCount && z < LW_TIMELINE_MAX_LAYERS; z++) {
    if ((wasMixing & (1u << z)) || changed(z)) lwTimelineLayerMixBegin(mixes, z, startedAtMs, fadeMs, kind, dir);
  }
}

// ---- the frame-rate guard -----------------------------------------------------

struct LwTimelineFpsGuard {
  bool armed = false;
  uint32_t windowStartedAtMs = 0;
  uint16_t frames = 0;
};

inline void lwTimelineFpsGuardReset(LwTimelineFpsGuard& guard) {
  guard.armed = false;
  guard.frames = 0;
}

// Call once per frame drawn while a per-zone mix runs. True when a whole
// window passed with fewer than LW_TIMELINE_MIN_MIX_FPS frames a second: the
// caller then finishes the transition as a held-picture mix.
inline bool lwTimelineFpsGuardFrame(LwTimelineFpsGuard& guard, uint32_t nowMs,
                                    uint16_t minFps = LW_TIMELINE_MIN_MIX_FPS,
                                    uint32_t windowMs = LW_TIMELINE_FPS_WINDOW_MS) {
  if (!guard.armed) {
    guard.armed = true;
    guard.windowStartedAtMs = nowMs;
    guard.frames = 0;
    return false;
  }
  if (guard.frames < UINT16_MAX) guard.frames++;
  const uint32_t span = nowMs - guard.windowStartedAtMs;
  if (span < windowMs) return false;
  const bool slow = static_cast<uint64_t>(guard.frames) * 1000u < static_cast<uint64_t>(minFps) * span;
  guard.windowStartedAtMs = nowMs;
  guard.frames = 0;
  return slow;
}
