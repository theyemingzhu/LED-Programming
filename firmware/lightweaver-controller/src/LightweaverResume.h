#pragma once

// A piece carries on with what a person last chose (docs/resume.md).
//
// Capability `resumeState`. The card keeps one small record: the look, the
// brightness and whether it was playing, held or off. A change is written once
// it has been left alone for 30 s, and only when it differs from what is stored,
// so a dial being turned costs one write and a glow costs none.
//
// Only a person's own actions call the note functions below. A Moment of the
// playlist, the time of day, sound, a stream and a wiring test never do.
//
// Everything in this file is plain data and arithmetic with no Arduino in it:
// tests/resume.cpp runs it on a host. LightweaverResume.cpp is the card's side.

#include <stddef.h>
#include <stdint.h>
#include <string.h>

namespace lightweaver {

constexpr uint8_t kResumeStateVersion = 1;
constexpr uint32_t kResumeSettleMs = 30000;
// A restart does not wait for the 30 s. A brightness younger than this may be
// the low half of a glow, so the one before it is kept instead.
constexpr uint32_t kResumeBrightnessSteadyMs = 5000;
constexpr size_t kResumeLookMax = 64;  // the longest look id /api/control takes
constexpr uint16_t kResumeFull = 1000;
constexpr uint16_t kResumeLowest = 20;  // the 2% floor of every brightness control
constexpr size_t kResumeRecordMaxBytes = 18 + kResumeLookMax;

// Brightness in thousandths. A person can set it in three places, and each
// multiplies the next, below the project's own limit and the power limit.
struct ResumeLevels {
  uint16_t zones = 0;  // the brightness slider; 0 = as the look brings it
  uint16_t dial = kResumeFull;
  uint16_t look = 0;   // the phone player's brightness for this look; 0 = as saved
};

struct ResumeRecord {
  bool any = false;    // a person has chosen something on this card
  char look[kResumeLookMax + 1] = {};
  ResumeLevels levels;
  bool held = false;   // the piece stays on `look` while its playlist waits
  bool off = false;
  bool keepOnce = false;  // the next change of the project's start is not a person's
  uint32_t startKey = 0;  // how the project starts by itself, as of this choice
};

struct ResumeKeeper {
  ResumeRecord stored;    // what is in storage
  ResumeRecord now;       // what a person has chosen up to this moment
  ResumeRecord reported;  // what the next start brings back, as /api/status says it
  bool pending = false;
  uint32_t changedAt = 0;
  // The brightness before the latest run of brightness changes.
  ResumeLevels steady;
  bool brightnessTouched = false;
  uint32_t brightnessAt = 0;
  // What a brightness was before a person first moved it, so that putting it
  // back counts as not moving it.
  uint16_t zonesFrom = 0;
  uint16_t lookFrom = 0;
};

inline bool resumeSameLevels(const ResumeLevels& a, const ResumeLevels& b) {
  return a.zones == b.zones && a.dial == b.dial && a.look == b.look;
}
inline bool resumeSame(const ResumeRecord& a, const ResumeRecord& b) {
  return a.any == b.any && !strcmp(a.look, b.look) && resumeSameLevels(a.levels, b.levels) &&
         a.held == b.held && a.off == b.off && a.keepOnce == b.keepOnce && a.startKey == b.startKey;
}

inline uint16_t resumeThousandths(float value) {
  if (!(value > 0.0f)) return kResumeLowest;  // also NaN
  if (value >= 1.0f) return kResumeFull;
  const uint16_t rounded = static_cast<uint16_t>(value * 1000.0f + 0.5f);
  return rounded < kResumeLowest ? kResumeLowest : rounded;
}

inline uint32_t resumeHash(uint32_t hash, const void* bytes, size_t count) {
  const uint8_t* at = static_cast<const uint8_t*>(bytes);
  for (size_t i = 0; i < count; i++) hash = (hash ^ at[i]) * 16777619U;
  return hash;
}
constexpr uint32_t kResumeHashSeed = 2166136261U;

// How a project starts by itself: its start look, then each playlist entry in
// order. Never 0, which means "not known yet".
class ResumeStartKey {
 public:
  void add(const char* text) { hash_ = resumeHash(hash_, text ? text : "", text ? strlen(text) + 1 : 1); }
  uint32_t value() const { return hash_ ? hash_ : 1; }
 private:
  uint32_t hash_ = kResumeHashSeed;
};

// ---- storage ----
// version, flags, three levels, start key, id length, id, checksum. Little-endian.

inline void resumePut(uint8_t* out, size_t& at, uint32_t value, uint8_t bytes) {
  for (uint8_t i = 0; i < bytes; i++) out[at++] = static_cast<uint8_t>(value >> (8 * i));
}
inline uint32_t resumeGet(const uint8_t* in, size_t& at, uint8_t bytes) {
  uint32_t value = 0;
  for (uint8_t i = 0; i < bytes; i++) value |= static_cast<uint32_t>(in[at++]) << (8 * i);
  return value;
}

inline size_t resumeEncode(const ResumeRecord& record, uint8_t (&out)[kResumeRecordMaxBytes]) {
  size_t at = 0;
  const size_t length = strlen(record.look);
  resumePut(out, at, kResumeStateVersion, 1);
  resumePut(out, at, (record.held ? 1U : 0U) | (record.off ? 2U : 0U) | (record.keepOnce ? 4U : 0U), 1);
  resumePut(out, at, record.levels.zones, 2);
  resumePut(out, at, record.levels.dial, 2);
  resumePut(out, at, record.levels.look, 2);
  resumePut(out, at, record.startKey, 4);
  resumePut(out, at, static_cast<uint32_t>(length), 1);
  memcpy(out + at, record.look, length);
  at += length;
  resumePut(out, at, resumeHash(kResumeHashSeed, out, at), 4);
  return at;
}

inline bool resumeLevelFits(uint16_t level, bool mayBeUnset) {
  return (mayBeUnset && level == 0) || (level >= kResumeLowest && level <= kResumeFull);
}

// False for anything that is not exactly a record: the card then starts as its
// project says.
inline bool resumeDecode(const uint8_t* in, size_t bytes, ResumeRecord& out) {
  out = ResumeRecord();
  if (bytes < 17 || bytes > kResumeRecordMaxBytes) return false;
  size_t at = bytes - 4;
  if (resumeGet(in, at, 4) != resumeHash(kResumeHashSeed, in, bytes - 4)) return false;
  at = 0;
  if (resumeGet(in, at, 1) != kResumeStateVersion) return false;
  const uint32_t flags = resumeGet(in, at, 1);
  ResumeRecord read;
  read.any = true;
  read.held = (flags & 1U) != 0;
  read.off = (flags & 2U) != 0;
  read.keepOnce = (flags & 4U) != 0;
  read.levels.zones = static_cast<uint16_t>(resumeGet(in, at, 2));
  read.levels.dial = static_cast<uint16_t>(resumeGet(in, at, 2));
  read.levels.look = static_cast<uint16_t>(resumeGet(in, at, 2));
  read.startKey = resumeGet(in, at, 4);
  const size_t length = resumeGet(in, at, 1);
  if (length > kResumeLookMax || at + length + 4 != bytes || memchr(in + at, 0, length)) return false;
  if (!resumeLevelFits(read.levels.zones, true) || !resumeLevelFits(read.levels.dial, false) ||
      !resumeLevelFits(read.levels.look, true)) return false;
  memcpy(read.look, in + at, length);
  read.look[length] = '\0';
  out = read;
  return true;
}

// ---- what a person does ----

// Every note goes through here. When the project's own start has changed since
// the last choice (the playlist was edited), that edit is the newer choice.
inline void resumeBegin(ResumeKeeper& keeper, uint32_t startKey) {
  ResumeRecord& now = keeper.now;
  now.any = true;
  if (now.startKey == startKey) return;
  if (now.startKey != 0) {
    now.look[0] = '\0';
    now.held = false;
  }
  now.startKey = startKey;
}
inline void resumeTouched(ResumeKeeper& keeper, uint32_t at) {
  keeper.changedAt = at;
  keeper.pending = !resumeSame(keeper.now, keeper.stored);
}

inline void resumeSetLook(ResumeRecord& record, const char* id) {
  const size_t length = id ? strlen(id) : 0;
  if (length > kResumeLookMax) { record.look[0] = '\0'; return; }
  memmove(record.look, id ? id : "", length);
  record.look[length] = '\0';
}

// `id` is "" for something the project does not hold, such as a pattern tried out. `zones`: the brightness the parts have now that it
// plays, < 0 when they differ. A look can set its own, and then what the slider
// said before is gone.
inline void resumeNoteLook(ResumeKeeper& keeper, const char* id, float zones, bool playlistWaits,
                           bool off, uint32_t startKey, uint32_t at) {
  resumeBegin(keeper, startKey);
  resumeSetLook(keeper.now, id);
  keeper.now.held = playlistWaits;
  keeper.now.off = off;
  keeper.now.levels.look = 0;
  if (zones < 0.0f || resumeThousandths(zones) != keeper.now.levels.zones) keeper.now.levels.zones = 0;
  keeper.steady = keeper.now.levels;
  resumeTouched(keeper, at);
}

inline void resumeNotePlaying(ResumeKeeper& keeper, bool off, uint32_t startKey, uint32_t at) {
  resumeBegin(keeper, startKey);
  keeper.now.held = false;
  keeper.now.off = off;
  resumeTouched(keeper, at);
}

inline void resumeNotePower(ResumeKeeper& keeper, bool off, uint32_t startKey, uint32_t at) {
  resumeBegin(keeper, startKey);
  keeper.now.off = off;
  resumeTouched(keeper, at);
}

inline void resumeBrightnessMoves(ResumeKeeper& keeper, uint32_t startKey, uint32_t at) {
  resumeBegin(keeper, startKey);
  if (!keeper.brightnessTouched || at - keeper.brightnessAt >= kResumeBrightnessSteadyMs) {
    keeper.steady = keeper.now.levels;
  }
  keeper.brightnessTouched = true;
  keeper.brightnessAt = at;
}
// `before` < 0: not known, so there is nothing to put back.
inline void resumeMoveLevel(uint16_t& level, uint16_t& from, float before, float value) {
  const uint16_t next = resumeThousandths(value);
  if (level == 0) from = before > 0.0f ? resumeThousandths(before) : 0;
  level = next == from ? 0 : next;
}
inline void resumeNoteZones(ResumeKeeper& keeper, float before, float value, uint32_t startKey, uint32_t at) {
  resumeBrightnessMoves(keeper, startKey, at);
  resumeMoveLevel(keeper.now.levels.zones, keeper.zonesFrom, before, value);
  resumeTouched(keeper, at);
}
inline void resumeNoteLookLevel(ResumeKeeper& keeper, float before, float value, uint32_t startKey, uint32_t at) {
  resumeBrightnessMoves(keeper, startKey, at);
  resumeMoveLevel(keeper.now.levels.look, keeper.lookFrom, before, value);
  resumeTouched(keeper, at);
}
inline void resumeNoteDial(ResumeKeeper& keeper, float value, uint32_t startKey, uint32_t at) {
  resumeBrightnessMoves(keeper, startKey, at);
  keeper.now.levels.dial = resumeThousandths(value);
  resumeTouched(keeper, at);
}

// "Recover lights": the person wants to see light, so a kept "off" or a very low
// brightness must not bring the dark back at the next start.
inline void resumeNoteRecovery(ResumeKeeper& keeper, uint32_t startKey, uint32_t at) {
  resumeBegin(keeper, startKey);
  keeper.now.off = false;
  keeper.now.levels = ResumeLevels();
  keeper.steady = keeper.now.levels;
  resumeTouched(keeper, at);
}

// ---- writing ----

inline bool resumeDue(const ResumeKeeper& keeper, uint32_t at) {
  return keeper.pending && at - keeper.changedAt >= kResumeSettleMs;
}
inline void resumeWritten(ResumeKeeper& keeper, bool ok, uint32_t at) {
  if (!ok) { keeper.changedAt = at; return; }  // try again in 30 s
  keeper.stored = keeper.now;
  keeper.reported = keeper.now;
  keeper.pending = false;
}
// The card is about to restart by itself. True when there is something to write.
inline bool resumeBeforeRestart(ResumeKeeper& keeper, uint32_t at) {
  if (!keeper.pending) return false;
  if (keeper.brightnessTouched && at - keeper.brightnessAt < kResumeBrightnessSteadyMs) {
    keeper.now.levels = keeper.steady;
  }
  keeper.pending = !resumeSame(keeper.now, keeper.stored);
  return keeper.pending;
}

// ---- starting ----

struct ResumeBoot {
  bool blocked = false;   // crash loop, wiring test, recovery, bench setup, safe mode
  bool powerCut = false;  // the plug was pulled, or the card cannot tell
  uint32_t startKey = 0;
};

// Settles the record for this start. False: start as the project says.
inline bool resumeAtBoot(ResumeKeeper& keeper, const ResumeBoot& boot, uint32_t at) {
  ResumeRecord& now = keeper.now;
  if (!now.any || boot.blocked) return false;
  if (now.startKey != boot.startKey && !now.keepOnce) {
    // The project was saved with another start look or playlist. That is the
    // newest choice: it starts, lit, at the brightness that was kept.
    now.look[0] = '\0';
    now.held = false;
    now.off = false;
    now.levels.look = 0;
  }
  now.startKey = boot.startKey;
  now.keepOnce = false;
  // Pulling the plug is how people wake a dark piece (docs/dark-piece.md).
  if (boot.powerCut) now.off = false;
  keeper.reported = now;
  keeper.steady = now.levels;
  resumeTouched(keeper, at);
  return true;
}
// The project no longer has the look, or cannot play it.
inline void resumeLookGone(ResumeKeeper& keeper, uint32_t at) {
  keeper.now.look[0] = '\0';
  keeper.now.held = false;
  keeper.now.levels.look = 0;
  keeper.reported = keeper.now;
  keeper.steady = keeper.now.levels;
  resumeTouched(keeper, at);
}

// ---- what is said about it ----

inline const char* resumeStateName(const ResumeRecord& record) {
  return record.off ? "off" : record.held ? "paused" : "playing";
}
inline bool resumeStateFromName(const char* name, bool& held, bool& off) {
  if (!name) return false;
  held = !strcmp(name, "paused");
  off = !strcmp(name, "off");
  return held || off || !strcmp(name, "playing");
}
// One number for the three places a person can set it.
inline uint16_t resumeBrightness(const ResumeRecord& record) {
  uint32_t level = record.levels.dial;
  if (record.levels.zones) level = (level * record.levels.zones + 500) / 1000;
  if (record.levels.look) level = (level * record.levels.look + 500) / 1000;
  return static_cast<uint16_t>(level < kResumeLowest ? kResumeLowest : level);
}

// Another card's record, handed to this one. Full brightness is "as the look
// brings it", so a look whose parts differ keeps their differences.
inline void resumeTake(ResumeKeeper& keeper, const char* look, float brightness, bool held, bool off,
                       uint32_t startKey) {
  ResumeRecord taken;
  taken.any = true;
  resumeSetLook(taken, look);
  const uint16_t level = resumeThousandths(brightness);
  taken.levels.zones = level == kResumeFull ? 0 : level;
  taken.held = held;
  taken.off = off;
  taken.startKey = startKey;
  keeper.now = taken;
  keeper.steady = taken.levels;
  keeper.pending = !resumeSame(keeper.now, keeper.stored);
}

}  // namespace lightweaver
