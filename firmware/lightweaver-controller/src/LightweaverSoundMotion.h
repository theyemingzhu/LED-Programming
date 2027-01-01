#pragma once

// Sound that moves across the piece (capability soundReactions 2): every light
// answers from where it sits. Bass travels out from the middle, voices climb and
// turn the colour, high notes spark, and each melody note lights one petal.
//
// The twin of Studio's lib/soundMotion.js, which explains the choices. The two
// share the numbers in lib/soundMotion.golden.json, checked by
// tests/sound-motion.mjs. Arduino-free. Like every sound reaction it changes how
// much, never how fast: no pattern clock is read or written.
//
// The card hears three levels and no note names, so notes step round the petals.

#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <cstring>

#include "LightweaverFlashGuard.h"
#include "LightweaverShapeMap.h"

namespace lightweaver {

// The twelfth byte of a reaction. 0 is a reaction without movement.
enum SoundMotionStyle : uint8_t {
  kMotionNone = 0, kMotionPulse = 1, kMotionKick = 2, kMotionSwell = 3,
  kMotionBloom = 4, kMotionSparkle = 5, kMotionFull = 6,
};
constexpr uint8_t LW_MOTION_STYLE_MAX = kMotionFull;

constexpr int kMotionWaves = 4;
constexpr float kMotionWaveLifeMs = 1100.0f;
constexpr float kMotionWaveCrossMs = 620.0f;
constexpr int kMotionSparks = 5;
constexpr float kMotionSparkLifeMs = 420.0f;
constexpr uint32_t kMotionSparkGapMs = 110;
constexpr int kMotionHistory = 20;
constexpr float kMotionHistoryStepMs = 40.0f;
constexpr float kMotionClimbMs = 640.0f;
constexpr float kMotionVoiceHueSteps = -110.0f;
constexpr int kMotionNotes = 6;
constexpr float kMotionNoteLifeMs = 1700.0f;
constexpr uint32_t kMotionNoteGapMs = 150;
constexpr int kMotionPetals = 8;
constexpr uint32_t kMotionMaxDtMs = 250;
constexpr float kMotionNeutralLight = 0.7f;

inline float motionClamp(float value) { return value > 0.0f ? (value < 1.0f ? value : 1.0f) : 0.0f; }
inline float motionSmooth(float value) {
  const float x = motionClamp(value);
  return x * x * (3.0f - 2.0f * x);
}
inline float motionFract(float value) { return value - std::floor(value); }
// Rounds a half up, as Studio does.
inline int motionRound(float value) { return static_cast<int>(std::floor(value + 0.5f)); }

// Says when a level jumps: up by `rise` from its last low, at most every `gapMs`.
struct SoundJump {
  float rise;
  uint32_t gapMs;
  float low = 0.0f;
  float peak = 0.0f;
  bool armed = true;
  bool fired = false;
  uint32_t last = 0;

  SoundJump(float riseBy, uint32_t gap) : rise(riseBy), gapMs(gap) {}

  float step(float level, uint32_t nowMs) {
    if (!armed) {
      if (level > peak) peak = level;
      if (level < peak - rise * 0.5f) {
        armed = true;
        low = level;
      }
      return 0.0f;
    }
    if (level < low) low = level;
    if (level - low < rise || (fired && nowMs - last < gapMs)) return 0.0f;
    armed = false;
    fired = true;
    peak = level;
    last = nowMs;
    return motionClamp(0.55f + (level - low) * 0.5f);
  }
};

// One thing that began at a moment and fades: a wave, a spark or a note.
struct MotionEvent {
  float age = 0.0f;
  float strength = 0.0f;
  uint16_t seed = 0;   // sparks
  uint8_t petal = 0;   // notes
  float tint = 0.0f;   // notes, 0..11
};

// Newest first; the oldest drops off when it is full.
template <int Size>
struct MotionEvents {
  MotionEvent items[Size];
  int count = 0;

  void age(float dtMs, float lifeMs) {
    int kept = 0;
    for (int i = 0; i < count; i++) {
      items[i].age += dtMs;
      if (items[i].age < lifeMs) items[kept++] = items[i];
    }
    count = kept;
  }
  void add(const MotionEvent& event) {
    if (count < Size) count++;
    for (int i = count - 1; i > 0; i--) items[i] = items[i - 1];
    items[0] = event;
  }
};

struct SoundMotionState {
  float presence = 0.0f, bass = 0.0f, voice = 0.0f, high = 0.0f, room = 0.0f, fill = 0.0f, tone = 0.0f;
  float sinceStep = 0.0f;
  float history[kMotionHistory] = {};  // newest first
  float tones[kMotionHistory] = {};
  MotionEvents<kMotionWaves> waves;
  MotionEvents<kMotionSparks> sparks;
  MotionEvents<kMotionNotes> notes;
  FlashGuard bassGuard, voiceGuard;
  SoundJump bassJump{0.3f, kFlashGapMs}, voiceJump{0.2f, kMotionNoteGapMs}, highJump{0.16f, kMotionSparkGapMs};
  uint16_t seed = 0;
  uint8_t petal = 0;
  bool noteSeen = false;
  uint32_t lastNoteMs = 0;
  bool petalSeen[kMotionPetals] = {};
  uint32_t petalMs[kMotionPetals] = {};
  bool ticked = false;
  uint32_t lastMs = 0;

  static float follow(float from, float to, float dtMs, float riseMs, float fallMs) {
    return from + (to - from) * (1.0f - std::exp(-dtMs / (to > from ? riseMs : fallMs)));
  }

  // Once per rendered frame, with the levels as they arrive (0..1, not smoothed).
  void tick(uint32_t nowMs, const float raw[3], bool alive) {
    uint32_t elapsed = ticked ? nowMs - lastMs : 0;  // wrap-safe
    if (elapsed > kMotionMaxDtMs) elapsed = kMotionMaxDtMs;
    lastMs = nowMs;
    ticked = true;
    const float dt = static_cast<float>(elapsed);
    const float b = motionClamp(raw[0]), m = motionClamp(raw[1]), h = motionClamp(raw[2]);
    bass = follow(bass, bassGuard.step(b, nowMs), dt, 20.0f, 170.0f);
    voice = follow(voice, voiceGuard.step(m, nowMs), dt, 90.0f, 420.0f);
    high = follow(high, h, dt, 10.0f, 120.0f);
    float loudest = b * 0.8f;
    if (m > loudest) loudest = m;
    if (h * 0.7f > loudest) loudest = h * 0.7f;
    room = follow(room, loudest, dt, 700.0f, 2600.0f);
    fill = follow(fill, motionClamp(bass * 0.45f + voice * 0.5f + high * 0.3f), dt, 260.0f, 800.0f);
    presence = motionClamp(presence + (alive ? dt : -dt) / 1200.0f);

    waves.age(dt, kMotionWaveLifeMs);
    const float hit = bassJump.step(b, nowMs);
    if (hit > 0.0f) {
      MotionEvent wave;
      wave.strength = hit;
      waves.add(wave);
    }

    sparks.age(dt, kMotionSparkLifeMs);
    const float glint = highJump.step(h, nowMs);
    if (glint > 0.0f) {
      MotionEvent spark;
      spark.strength = glint;
      spark.seed = ++seed;
      sparks.add(spark);
    }

    notes.age(dt, kMotionNoteLifeMs);
    const float sung = voiceJump.step(m, nowMs);
    if (sung > 0.0f && (!noteSeen || nowMs - lastNoteMs >= kMotionNoteGapMs)) {
      const uint8_t next = static_cast<uint8_t>((petal + 3) % kMotionPetals);
      if (!petalSeen[next] || nowMs - petalMs[next] >= kFlashGapMs) {
        petal = next;
        petalSeen[next] = true;
        petalMs[next] = nowMs;
        noteSeen = true;
        lastNoteMs = nowMs;
        MotionEvent note;
        note.strength = motionClamp(0.45f + m * 0.55f);
        note.petal = petal;
        note.tint = petal * 1.5f;
        notes.add(note);
      }
    }

    tone = follow(tone, notes.count ? 0.2f + 0.8f * notes.items[0].tint / 11.0f : 0.5f, dt, 160.0f, 160.0f);
    sinceStep += dt;
    while (sinceStep >= kMotionHistoryStepMs) {
      sinceStep -= kMotionHistoryStepMs;
      for (int i = kMotionHistory - 1; i > 0; i--) {
        history[i] = history[i - 1];
        tones[i] = tones[i - 1];
      }
      history[0] = voice;
      tones[0] = tone;
    }
  }
};

inline SoundMotionState& soundMotion() {
  static SoundMotionState state;
  return state;
}

// Where a light sits: u 0 in the middle to 1 farthest out, v 0 at the bottom to
// 1 at the top, a 0..1 around, and its number in the piece.
struct MotionPlace {
  float u = 0.0f, v = 0.0f, a = 0.0f;
  uint32_t index = 0;
};

struct MotionEffect {
  float light = kMotionNeutralLight;  // 0.7 leaves the look as it is
  int hue = 0;        // steps of 256
  float rich = 0.0f;  // more saturation
  float spark = 0.0f; // toward white
};

inline bool motionSparkPicks(uint32_t index, uint32_t seed, float share) {
  uint32_t x = ((index + 1u) * 0x9E3779B1u) ^ ((seed + 7u) * 0x85EBCA6Bu);
  x = (x ^ (x >> 15)) * 0x2C1B3C6Du;
  x ^= x >> 13;
  return static_cast<float>(x & 0xffffu) < share * 65536.0f;
}

inline float motionWaveAt(const SoundMotionState& motion, float u) {
  float light = 0.0f;
  for (int i = 0; i < motion.waves.count; i++) {
    const MotionEvent& wave = motion.waves.items[i];
    const float behind = wave.age / kMotionWaveCrossMs * 1.15f - u;
    if (behind < -0.1f || behind > 0.75f) continue;
    const float shape = behind < 0.0f ? 1.0f + behind / 0.1f : 1.0f - behind / 0.75f;
    const float here = shape * shape * wave.strength * (1.0f - 0.45f * wave.age / kMotionWaveLifeMs);
    if (here > light) light = here;
  }
  return light;
}

inline float motionClimbAt(const SoundMotionState& motion, const float* list, float v) {
  float at = (v * kMotionClimbMs + motion.sinceStep) / kMotionHistoryStepMs;
  if (at < 0.0f) at = 0.0f;
  int index = static_cast<int>(at);
  if (index > kMotionHistory - 2) index = kMotionHistory - 2;
  float part = at - index;
  if (part > 1.0f) part = 1.0f;
  return list[index] * (1.0f - part) + list[index + 1] * part;
}

inline float motionSparkAt(const SoundMotionState& motion, uint32_t index, float more) {
  float light = 0.0f;
  for (int i = 0; i < motion.sparks.count; i++) {
    const MotionEvent& spark = motion.sparks.items[i];
    if (!motionSparkPicks(index, spark.seed, (0.02f + 0.04f * spark.strength) * more)) continue;
    const float left = 1.0f - spark.age / kMotionSparkLifeMs;
    const float here = left * left * (0.5f + 0.5f * spark.strength);
    if (here > light) light = here;
  }
  return light;
}

inline float motionNoteAt(const SoundMotionState& motion, const MotionPlace& place, float& tint) {
  float light = 0.0f;
  tint = 0.0f;
  const float outer = motionClamp((place.u - 0.38f) / 0.2f);
  if (outer <= 0.0f) return light;
  for (int i = 0; i < motion.notes.count; i++) {
    const MotionEvent& note = motion.notes.items[i];
    const float offset = motionFract(place.a - static_cast<float>(note.petal) / kMotionPetals + 0.5f) - 0.5f;
    const float away = motionClamp((0.62f - std::fabs(offset) * kMotionPetals) / 0.24f);
    if (away <= 0.0f) continue;
    const float left = 1.0f - note.age / kMotionNoteLifeMs;
    const float start = note.age < 40.0f ? note.age / 40.0f : 1.0f;
    const float here = away * start * left * (0.4f + 0.6f * left) * note.strength * outer;
    if (here > light) {
      light = here;
      tint = note.tint;
    }
  }
  return light;
}

inline MotionEffect motionAt(uint8_t style, const SoundMotionState& motion, const MotionPlace& place) {
  MotionEffect out;
  const float awake = motionSmooth(motion.room / 0.35f);
  const float rest = 0.5f + (0.13f - 0.5f) * awake;
  switch (style) {
    case kMotionPulse: {
      const float edge = motion.bass * 1.3f - place.u;
      out.light = rest + (1.0f - rest) * motionSmooth(0.25f + edge / 0.4f) * motionClamp(motion.bass * 4.0f);
      out.hue = motionRound(22.0f * motionClamp(1.0f - std::fabs(edge) / 0.3f) * motionClamp(motion.bass * 2.0f));
      break;
    }
    case kMotionKick:
      out.light = rest + (1.0f - rest) * motionWaveAt(motion, place.u);
      break;
    case kMotionSwell:
      out.light = rest + (1.0f - rest) * motionSmooth(0.5f + (motion.fill * 1.2f - 0.12f - place.v) / 0.26f) * awake;
      break;
    case kMotionBloom: {
      const float voice = motionClimbAt(motion, motion.history, place.v);
      out.light = rest + 0.12f + (0.88f - rest) * voice;
      out.hue = motionRound(kMotionVoiceHueSteps * voice * motionClimbAt(motion, motion.tones, place.v));
      out.rich = 0.5f * voice;
      break;
    }
    case kMotionSparkle:
      out.light = 0.5f - 0.18f * awake;
      out.spark = motionSparkAt(motion, place.index, 1.0f);
      break;
    case kMotionFull: {
      const float wave = motionClamp(motionWaveAt(motion, place.u) * 1.35f) * motionClamp((0.66f - place.u) / 0.2f);
      float tint = 0.0f;
      const float note = motionNoteAt(motion, place, tint);
      const float floorLight = rest + 0.1f * awake;
      out.light = floorLight + (1.0f - floorLight) * (wave > note ? wave : note);
      out.hue = motionRound(static_cast<float>(motionRound(14.0f - tint * 10.0f)) * motionClamp(note * 2.5f));
      out.rich = 0.6f * note;
      out.spark = motionSparkAt(motion, place.index, place.u > 0.7f ? 1.6f : 0.4f);
      break;
    }
    default: break;
  }
  return out;
}

// A light's value (0..255) after `light`: dimmed under 0.7, lifted toward the
// look's own brightest light above it, never past it.
inline float motionValue(float value, float light, float ceiling) {
  if (light <= kMotionNeutralLight) return value * light / kMotionNeutralLight;
  const float gap = ceiling > value ? ceiling - value : 0.0f;
  return value + gap * 0.8f * (light - kMotionNeutralLight) / (1.0f - kMotionNeutralLight);
}

// Where every light of the piece sits, worked out once from the position table
// (y grows downward there) and kept until the table changes. With no table, or no
// memory for the answer, the piece is one line that runs along itself.
struct MotionPlaces {
  struct Packed { uint16_t u, v, a; };
  Packed* packed = nullptr;
  uint16_t count = 0;
  char sha[65] = {};
  uint32_t layoutKey = 0;

  static uint16_t pack(float value) { return static_cast<uint16_t>(motionClamp(value) * 65535.0f + 0.5f); }

  void clear() {
    std::free(packed);
    packed = nullptr;
    count = 0;
  }

  // Cheap when nothing changed. Call before drawing a frame that moves. A table
  // is known by its content (sha) and the wiring it was flipped for.
  void refresh(const ShapeMapState& table) {
    const ShapePixel* pixels = table.pixels;
    const uint16_t pixelCount = pixels ? table.count : 0;
    if (pixelCount == seenCount && layoutKey == table.layoutKey && std::strcmp(sha, table.sha) == 0) return;
    seenCount = pixelCount;
    layoutKey = table.layoutKey;
    std::memcpy(sha, table.sha, sizeof(sha));
    clear();
    if (pixels == nullptr || pixelCount == 0) return;
    float x0 = 2.0f, x1 = -1.0f, y0 = 2.0f, y1 = -1.0f;
    for (uint16_t i = 0; i < pixelCount; i++) {
      if (!shapePixelActive(pixels[i])) continue;
      if (pixels[i].x < x0) x0 = pixels[i].x;
      if (pixels[i].x > x1) x1 = pixels[i].x;
      if (pixels[i].y < y0) y0 = pixels[i].y;
      if (pixels[i].y > y1) y1 = pixels[i].y;
    }
    if (x1 < x0) return;  // no light has a place
    packed = static_cast<Packed*>(std::malloc(sizeof(Packed) * pixelCount));
    if (packed == nullptr) return;
    count = pixelCount;
    const float cx = (x0 + x1) / 2.0f, cy = (y0 + y1) / 2.0f;
    float far = 1e-6f;
    for (uint16_t i = 0; i < pixelCount; i++) {
      if (!shapePixelActive(pixels[i])) continue;
      const float reach = std::hypot(pixels[i].x - cx, pixels[i].y - cy);
      if (reach > far) far = reach;
    }
    const bool flat = y1 - y0 < (x1 - x0) * 0.05f;
    const float width = x1 - x0 > 1e-6f ? x1 - x0 : 1e-6f;
    const float height = y1 - y0 > 1e-6f ? y1 - y0 : 1e-6f;
    for (uint16_t i = 0; i < pixelCount; i++) {
      if (!shapePixelActive(pixels[i])) {
        packed[i] = Packed{pack(0.5f), pack(0.5f), 0};
        continue;
      }
      const float dx = pixels[i].x - cx, dy = cy - pixels[i].y;
      const float v = flat ? (pixels[i].x - x0) / width : (y1 - pixels[i].y) / height;
      const float a = flat ? v : motionFract(std::atan2(dy, dx) / 6.28318530718f);
      packed[i] = Packed{pack(std::hypot(dx, dy) / far), pack(v), pack(a)};
    }
  }

  MotionPlace at(uint16_t index, uint16_t total) const {
    MotionPlace place;
    place.index = index;
    if (packed != nullptr && index < count) {
      place.u = packed[index].u / 65535.0f;
      place.v = packed[index].v / 65535.0f;
      place.a = packed[index].a / 65535.0f;
      return place;
    }
    const float along = total > 1 ? static_cast<float>(index) / (total - 1) : 0.0f;
    place.u = std::fabs(along * 2.0f - 1.0f);
    place.v = along;
    place.a = along;
    return place;
  }

 private:
  uint16_t seenCount = 0;
};

inline MotionPlaces& motionPlaces() {
  static MotionPlaces places;
  return places;
}

}  // namespace lightweaver
