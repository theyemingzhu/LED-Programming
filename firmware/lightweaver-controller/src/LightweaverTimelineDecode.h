#pragma once

// The root "timeline" key of a project (docs/timeline.md, section 4): one
// walk serves the strict check and the lenient boot parse. Arduino-free;
// tests/timeline-golden.cpp runs it on a host.

#include <ArduinoJson.h>

#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstring>

#include "LightweaverTimeline.h"

// ---- the root "timeline" key (contract section 4) ---------------------------
//
// One walk over the JSON serves both the strict check (refuse with a sentence)
// and the lenient boot parse (skip what does not fit). The resolver answers
// from the parsed project:
//   uint32_t momentLengthMs(const char* id) const;   0 = not a Moment of the playlist
//   uint8_t zoneIndex(const char* momentId, const char* zoneId) const;
//                                                    LW_TIMELINE_NO_ZONE = not in its zone set
// The sink takes what was accepted (every call returns false to stop):
//   void end(uint8_t end);
//   bool fade(const char* id, uint32_t ms, uint8_t kind, uint8_t dir);
//   bool cue(const char* id, uint32_t atMs, uint8_t zone, uint32_t fadeMs, uint8_t kind, uint8_t dir,
//            JsonObjectConst look);
//   bool point(const char* id, uint32_t atMs, uint8_t level);
//   bool speed(const char* id, uint32_t atMs, uint16_t rate);
//
// Fade kinds: blend, wipe, dissolve, dark, cut. A kind the card does not know
// (a newer Studio's) plays as blend rather than refusing the project; a kind
// that is not text is refused (strict) or dropped (boot). `dir` is read only
// for a wipe: forward (absent), back, out, in; anything else is forward. A
// cue's `kind` is blend (absent), wipe or dissolve; dark or cut on a cue, or
// an unknown word, is blend.

namespace lw_timeline_detail {

inline bool refuse(char* message, size_t bytes, const char* text) {
  if (message && bytes) {
    std::strncpy(message, text, bytes - 1);
    message[bytes - 1] = '\0';
  }
  return false;
}

template <class... Args>
inline bool refusef(char* message, size_t bytes, const char* format, Args... args) {
  if (message && bytes) std::snprintf(message, bytes, format, args...);
  return false;
}

inline bool wholeMs(JsonVariantConst value, uint32_t maximum, uint32_t& out) {
  if (!value.is<uint32_t>()) return false;
  const uint32_t ms = value.as<uint32_t>();
  if (ms > maximum) return false;
  out = ms;
  return true;
}

inline bool optionalNumber(JsonObjectConst look, const char* key) {
  JsonVariantConst value = look[key];
  return value.isNull() || value.is<double>();
}

inline bool optionalInteger(JsonObjectConst look, const char* key) {
  JsonVariantConst value = look[key];
  return value.isNull() || value.is<int>();
}

// A fade or cue `kind`: absent is blend, text the card does not know is blend.
// False only when present and not text.
inline bool kindOf(JsonVariantConst value, uint8_t& kind) {
  kind = LW_FADE_BLEND;
  if (value.isNull()) return true;
  if (!value.is<const char*>()) return false;
  if (!lwTimelineFadeKindFrom(value.as<const char*>(), kind)) kind = LW_FADE_BLEND;
  return true;
}

// A wipe's `dir`; forward for any other kind or any word the card does not know.
inline uint8_t dirOf(JsonVariantConst value, uint8_t kind) {
  uint8_t dir = LW_WIPE_FORWARD;
  if (kind != LW_FADE_WIPE || !value.is<const char*>()) return LW_WIPE_FORWARD;
  if (!lwTimelineWipeDirFrom(value.as<const char*>(), dir)) dir = LW_WIPE_FORWARD;
  return dir;
}

inline bool optionalBool(JsonObjectConst look, const char* key) {
  JsonVariantConst value = look[key];
  return value.isNull() || value.is<bool>();
}

// A cue's look has the shape of one entry of looks[].zones[] without its id.
inline bool cueLookValid(JsonObjectConst look) {
  if (look.isNull()) return false;
  const char* pattern = look["patternId"] | "";
  if (!pattern[0]) return false;
  if (!look["id"].isNull()) return false;
  return optionalNumber(look, "brightness") && optionalNumber(look, "speed") &&
         optionalInteger(look, "hueShift") && optionalInteger(look, "customHue") &&
         optionalInteger(look, "customSaturation") && optionalBool(look, "customBreathe") &&
         optionalInteger(look, "breatheLowerPct") && optionalInteger(look, "breatheUpperPct") &&
         optionalInteger(look, "breatheCycleSeconds") && optionalBool(look, "customDrift") &&
         optionalBool(look, "blackout") && optionalBool(look, "mirrorFlip") &&
         (look["react"].isNull() || look["react"].is<double>());
}

}  // namespace lw_timeline_detail

template <class Resolver, class Sink>
inline bool lwTimelineDecode(JsonVariantConst value, const Resolver& resolver, Sink& sink, bool strict,
                             char* message, size_t messageBytes) {
  using namespace lw_timeline_detail;
  if (value.isNull()) return true;
  JsonObjectConst timeline = value.as<JsonObjectConst>();
  if (timeline.isNull()) {
    return strict ? refuse(message, messageBytes, "The timeline must be an object.") : true;
  }
  JsonVariantConst version = timeline["v"];
  if (!version.isNull() && (!version.is<int>() || version.as<int>() != LW_TIMELINE_VERSION)) {
    if (strict) return refuse(message, messageBytes, "This card plays timeline version 1 only.");
    return true;
  }

  uint8_t end = LW_TIMELINE_END_REPEAT;
  JsonVariantConst endValue = timeline["end"];
  if (!endValue.isNull()) {
    const char* endText = endValue | "";
    if (!lwTimelineEndFrom(endText, end)) {
      if (strict) {
        return refusef(message, messageBytes,
                       "The timeline end \"%.40s\" is not one the card knows. Use repeat, shuffle or hold.", endText);
      }
      end = LW_TIMELINE_END_REPEAT;
    }
  }
  sink.end(end);

  const char* lists[] = {"fades", "cues", "bright", "speed"};
  for (const char* key : lists) {
    JsonVariantConst list = timeline[key];
    if (!list.isNull() && !list.is<JsonArrayConst>()) {
      if (strict) return refusef(message, messageBytes, "The timeline %s must be a list.", key);
    }
  }

  // Counts first, so the refusal names the whole number the project uses.
  JsonArrayConst cues = timeline["cues"].as<JsonArrayConst>();
  JsonArrayConst points = timeline["bright"].as<JsonArrayConst>();
  JsonArrayConst fades = timeline["fades"].as<JsonArrayConst>();
  JsonArrayConst speeds = timeline["speed"].as<JsonArrayConst>();
  if (strict && cues.size() > LW_MAX_TIMELINE_CUES) {
    return refusef(message, messageBytes, "This project uses %u layer changes. This card holds %u.",
                   static_cast<unsigned>(cues.size()), static_cast<unsigned>(LW_MAX_TIMELINE_CUES));
  }
  if (strict && points.size() > LW_MAX_TIMELINE_POINTS) {
    return refusef(message, messageBytes, "This project uses %u brightness points. This card holds %u.",
                   static_cast<unsigned>(points.size()), static_cast<unsigned>(LW_MAX_TIMELINE_POINTS));
  }
  if (strict && speeds.size() > LW_MAX_TIMELINE_SPEED_POINTS) {
    return refusef(message, messageBytes, "This project uses %u speed points. This card holds %u.",
                   static_cast<unsigned>(speeds.size()), static_cast<unsigned>(LW_MAX_TIMELINE_SPEED_POINTS));
  }
  if (strict && fades.size() > LW_MAX_TIMELINE_FADES) {
    return refusef(message, messageBytes, "This project sets %u Moment fades. This card holds %u.",
                   static_cast<unsigned>(fades.size()), static_cast<unsigned>(LW_MAX_TIMELINE_FADES));
  }

  for (JsonVariantConst item : fades) {
    JsonObjectConst fade = item.as<JsonObjectConst>();
    const char* id = fade["id"] | "";
    uint8_t kind = LW_FADE_BLEND;
    uint32_t ms = 0;
    if (fade.isNull() || !id[0]) {
      if (strict) return refuse(message, messageBytes, "Each Moment fade must name its Moment.");
      continue;
    }
    if (!kindOf(fade["kind"], kind)) {
      if (strict) {
        return refusef(message, messageBytes,
                       "The fade of \"%.40s\" must name its kind as a word: blend, wipe, dissolve, dark or cut.", id);
      }
      continue;
    }
    if (!wholeMs(fade["ms"], LW_TIMELINE_MAX_FADE_MS, ms)) {
      if (strict) {
        return refusef(message, messageBytes,
                       "The fade of \"%.40s\" must be a whole number of milliseconds from 0 to 60000.", id);
      }
      continue;
    }
    if (resolver.momentLengthMs(id) == 0) {
      if (strict) {
        return refusef(message, messageBytes, "The timeline names \"%.40s\", which is not a Moment in the playlist.", id);
      }
      continue;
    }
    if (kind == LW_FADE_CUT) ms = 0;
    if (!sink.fade(id, ms, kind, dirOf(fade["dir"], kind))) return strict ? refuse(message, messageBytes, "The card could not keep the Moment fades.") : true;
  }

  for (JsonVariantConst item : cues) {
    JsonObjectConst cue = item.as<JsonObjectConst>();
    const char* id = cue["id"] | "";
    const char* zoneId = cue["zone"] | "";
    uint32_t at = 0;
    uint32_t fadeMs = 0;
    if (cue.isNull() || !id[0]) {
      if (strict) return refuse(message, messageBytes, "Each layer change must name its Moment.");
      continue;
    }
    const uint32_t length = resolver.momentLengthMs(id);
    if (length == 0) {
      if (strict) {
        return refusef(message, messageBytes, "The timeline names \"%.40s\", which is not a Moment in the playlist.", id);
      }
      continue;
    }
    if (!wholeMs(cue["at"], UINT32_MAX, at)) {
      if (strict) return refusef(message, messageBytes, "A layer change in \"%.40s\" must say when it happens, in whole milliseconds.", id);
      continue;
    }
    if (at > length) {
      if (strict) return refusef(message, messageBytes, "A layer change in \"%.40s\" comes after that Moment ends.", id);
      continue;
    }
    if (!wholeMs(cue["fadeMs"], LW_TIMELINE_MAX_FADE_MS, fadeMs)) {
      if (strict) {
        return refusef(message, messageBytes,
                       "A layer change in \"%.40s\" must fade over a whole number of milliseconds from 0 to 60000.", id);
      }
      continue;
    }
    const uint8_t zone = zoneId[0] ? resolver.zoneIndex(id, zoneId) : LW_TIMELINE_NO_ZONE;
    if (zone == LW_TIMELINE_NO_ZONE) {
      if (strict) {
        return refusef(message, messageBytes,
                       "A layer change in \"%.40s\" names the section \"%.40s\", which that Moment does not have.", id, zoneId);
      }
      continue;
    }
    JsonObjectConst look = cue["look"].as<JsonObjectConst>();
    if (!cueLookValid(look)) {
      if (strict) return refusef(message, messageBytes, "A layer change in \"%.40s\" must carry a look with a pattern.", id);
      continue;
    }
    uint8_t cueKind = LW_FADE_BLEND;
    if (!kindOf(cue["kind"], cueKind)) {
      if (strict) {
        return refusef(message, messageBytes,
                       "A layer change in \"%.40s\" must name its kind as a word: blend, wipe or dissolve.", id);
      }
      continue;
    }
    cueKind = lwTimelineMixKind(cueKind);
    if (!sink.cue(id, at, zone, fadeMs, cueKind, dirOf(cue["dir"], cueKind), look)) {
      return strict ? refuse(message, messageBytes, "The card could not keep the layer changes.") : true;
    }
  }

  for (JsonVariantConst item : points) {
    JsonObjectConst point = item.as<JsonObjectConst>();
    const char* id = point["id"] | "";
    uint32_t at = 0;
    if (point.isNull() || !id[0]) {
      if (strict) return refuse(message, messageBytes, "Each brightness point must name its Moment.");
      continue;
    }
    const uint32_t length = resolver.momentLengthMs(id);
    if (length == 0) {
      if (strict) {
        return refusef(message, messageBytes, "The timeline names \"%.40s\", which is not a Moment in the playlist.", id);
      }
      continue;
    }
    if (!wholeMs(point["at"], UINT32_MAX, at)) {
      if (strict) return refusef(message, messageBytes, "A brightness point in \"%.40s\" must say when it is, in whole milliseconds.", id);
      continue;
    }
    if (at > length) {
      if (strict) return refusef(message, messageBytes, "A brightness point in \"%.40s\" comes after that Moment ends.", id);
      continue;
    }
    JsonVariantConst levelValue = point["level"];
    if (!levelValue.is<int>() || levelValue.as<int>() < LW_TIMELINE_MIN_LEVEL ||
        levelValue.as<int>() > LW_TIMELINE_MAX_LEVEL) {
      if (strict) return refusef(message, messageBytes, "A brightness point in \"%.40s\" must be a level from 5 to 100.", id);
      continue;
    }
    if (!sink.point(id, at, static_cast<uint8_t>(levelValue.as<int>()))) {
      return strict ? refuse(message, messageBytes, "The card could not keep the brightness points.") : true;
    }
  }

  for (JsonVariantConst item : speeds) {
    JsonObjectConst point = item.as<JsonObjectConst>();
    const char* id = point["id"] | "";
    uint32_t at = 0;
    if (point.isNull() || !id[0]) {
      if (strict) return refuse(message, messageBytes, "Each speed point must name its Moment.");
      continue;
    }
    const uint32_t length = resolver.momentLengthMs(id);
    if (length == 0) {
      if (strict) {
        return refusef(message, messageBytes, "The timeline names \"%.40s\", which is not a Moment in the playlist.", id);
      }
      continue;
    }
    if (!wholeMs(point["at"], UINT32_MAX, at)) {
      if (strict) return refusef(message, messageBytes, "A speed point in \"%.40s\" must say when it is, in whole milliseconds.", id);
      continue;
    }
    if (at > length) {
      if (strict) return refusef(message, messageBytes, "A speed point in \"%.40s\" comes after that Moment ends.", id);
      continue;
    }
    JsonVariantConst rateValue = point["rate"];
    if (!rateValue.is<int>() || rateValue.as<int>() < LW_TIMELINE_MIN_RATE || rateValue.as<int>() > LW_TIMELINE_MAX_RATE) {
      if (strict) return refusef(message, messageBytes, "A speed point in \"%.40s\" must be a whole percent from 25 to 400.", id);
      continue;
    }
    if (!sink.speed(id, at, static_cast<uint16_t>(rateValue.as<int>()))) {
      return strict ? refuse(message, messageBytes, "The card could not keep the speed points.") : true;
    }
  }
  return true;
}
