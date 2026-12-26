#pragma once

// One picture over several pieces (capability wallPicture; docs/place-set.md).
//
// Each card of a set is told where its piece hangs on the wall: a shift and a
// scale of the piece's own position table (LightweaverShapeMap.h), and how much
// of the 0..1 box the wall fills. Given the same look and the same clock, every
// card then works out the same picture and shows the part its lights cover.
//
// Three ways a look is drawn on the wall (wallDrawingFor in
// LightweaverPatterns.cpp says which):
//   Line    drawn once on a line as wide as the wall, and each light takes the
//           color at its own x. Most looks.
//   Lights  worked out for every light from its place on the wall: shapes, the
//           signature looks, and looks with single sparks, whose sparks stay
//           single lights because they go by a light's number and not its x.
//   Own     cannot cross a wall (color journeys): the piece plays its own.
//
// Pure data and arithmetic, no Arduino dependency: tests/wall-picture.cpp runs
// this header and the shipped pattern renderer on a host.

#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstring>

#include "LightweaverShapeMap.h"

namespace lightweaver {

constexpr uint8_t LW_WALL_PICTURE_VERSION = 1;
// The wall's line. Every card must agree on it, so it is not a setting.
constexpr uint16_t kWallLineSamples = 256;
constexpr float kWallSlack = 0.001f;

enum class WallDrawing : uint8_t { Own, Line, Lights };

// The first thirty looks that are made of single sparks. On the wall's line a
// spark would light a whole column. Studio's copy for the drawing on screen is
// WALL_SPARK_LOOKS in lightweaver/src/lib/wallPicture.js.
constexpr const char* kWallSparkLooks[] = {"sparkle", "lightning", "matrix", "confetti", "twinkle"};

inline bool wallSparkLook(const char* id) {
  for (const char* spark : kWallSparkLooks) {
    if (id && std::strcmp(id, spark) == 0) return true;
  }
  return false;
}

// Where a piece hangs: its light at (u, v) is at (x + u*s, y + v*s) on the wall,
// and the wall fills w by h of the same 0..1 box.
struct WallPlace {
  float x = 0.0f, y = 0.0f, s = 1.0f, w = 1.0f, h = 1.0f;
  bool set = false;
};

inline bool wallPlaceValid(const WallPlace& p) {
  return std::isfinite(p.x) && std::isfinite(p.y) && std::isfinite(p.s) &&
         std::isfinite(p.w) && std::isfinite(p.h) &&
         p.x >= 0.0f && p.y >= 0.0f && p.s > 0.0f && p.s <= 1.0f &&
         p.w > 0.0f && p.w <= 1.0f && p.h > 0.0f && p.h <= 1.0f;
}

// Does a piece that fills spanX by spanY of its own box stay on the wall?
inline bool wallPlaceFits(const WallPlace& p, float spanX, float spanY) {
  return p.x + p.s * spanX <= p.w + kWallSlack && p.y + p.s * spanY <= p.h + kWallSlack;
}

inline bool wallPlaceSame(const WallPlace& a, const WallPlace& b) {
  if (!a.set || !b.set) return a.set == b.set;
  return a.x == b.x && a.y == b.y && a.s == b.s && a.w == b.w && a.h == b.h;
}

// What the card keeps: "LWW", a version byte, then x, y, s, w, h.
constexpr size_t kWallBlobBytes = 24;

inline void wallPlaceWrite(const WallPlace& p, uint8_t (&blob)[kWallBlobBytes]) {
  const uint8_t head[4] = {'L', 'W', 'W', 1};
  const float values[5] = {p.x, p.y, p.s, p.w, p.h};
  std::memcpy(blob, head, sizeof(head));
  std::memcpy(blob + sizeof(head), values, sizeof(values));
}

// Anything but a whole, valid record reads as "not on a wall".
inline WallPlace wallPlaceRead(const uint8_t* blob, size_t bytes) {
  WallPlace p;
  const uint8_t head[4] = {'L', 'W', 'W', 1};
  if (!blob || bytes != kWallBlobBytes || std::memcmp(blob, head, sizeof(head)) != 0) return p;
  float values[5];
  std::memcpy(values, blob + sizeof(head), sizeof(values));
  p.x = values[0]; p.y = values[1]; p.s = values[2]; p.w = values[3]; p.h = values[4];
  if (!wallPlaceValid(p)) return WallPlace{};
  p.set = true;
  return p;
}

// A frame's view of the wall from this card.
struct WallView {
  WallPlace place;
  const ShapePixel* places = nullptr;  // the piece's own table, logical order
  float spanX = 1.0f;
  float byW = 1.0f;
  // Shapes sit around the middle of the box, so the wall is moved there.
  float middleX = 0.0f, middleY = 0.0f;
  // Added to a light's number, so sparks differ from piece to piece.
  uint16_t indexOffset = 0;
};

// False when this card cannot draw its part now: no place, no table for every
// light, or a table that no longer fits the place.
inline bool wallViewPrepare(const WallPlace& place, const ShapePixel* places, uint16_t count,
                            uint32_t totalPixels, float spanX, float spanY, WallView& view) {
  if (!place.set || !places || totalPixels == 0 || count < totalPixels ||
      !wallPlaceFits(place, spanX, spanY)) return false;
  view.place = place;
  view.places = places;
  view.spanX = spanX;
  view.byW = 1.0f / place.w;
  view.middleX = (1.0f - place.w) * 0.5f;
  view.middleY = (1.0f - place.h) * 0.5f;
  uint32_t mixed = static_cast<uint32_t>(place.x * 65535.0f) * 0x9E3779B1U ^
                   static_cast<uint32_t>(place.y * 65535.0f) * 0x85EBCA77U;
  mixed ^= mixed >> 15;
  view.indexOffset = static_cast<uint16_t>(mixed % 32768U);
  return true;
}

inline float wallX(const WallView& view, uint32_t light) {
  return view.place.x + view.places[light].x * view.place.s;
}
inline float wallY(const WallView& view, uint32_t light) {
  return view.place.y + view.places[light].y * view.place.s;
}
inline bool wallLightActive(const WallView& view, uint32_t light) {
  return shapePixelActive(view.places[light]);
}
// How far across the wall a light is, 0 to 1.
inline float wallUnit(const WallView& view, uint32_t light) {
  const float unit = wallX(view, light) * view.byW;
  return unit < 0.0f ? 0.0f : unit > 1.0f ? 1.0f : unit;
}
inline uint16_t wallLightIndex(const WallView& view, uint32_t light) {
  return static_cast<uint16_t>(light + view.indexOffset);
}
inline ShapePixel wallShapePixel(const WallView& view, uint32_t light) {
  return shapePixelFromXY(wallX(view, light) + view.middleX, wallY(view, light) + view.middleY);
}

// The samples of the wall's line that this piece covers: only these are drawn.
struct WallSlice { uint16_t first; uint16_t count; };

inline WallSlice wallLineSlice(const WallView& view) {
  const float last = static_cast<float>(kWallLineSamples - 1);
  const float left = view.place.x * view.byW * last;
  const float right = (view.place.x + view.place.s * view.spanX) * view.byW * last;
  const int first = static_cast<int>(left < 0.0f ? 0.0f : left > last ? last : left);
  int end = static_cast<int>(right < 0.0f ? 0.0f : right) + 2;
  if (end > kWallLineSamples) end = kWallLineSamples;
  if (end <= first) end = first + 1;
  return WallSlice{static_cast<uint16_t>(first), static_cast<uint16_t>(end - first)};
}

// Gives `count` lights from `start` the line's color at their place, mixed from
// the two samples beside it. `line` holds the slice.
template <typename Pixel>
inline void wallSampleLine(const WallView& view, const WallSlice& slice, const Pixel* line,
                           Pixel* leds, uint32_t start, uint32_t count) {
  for (uint32_t light = start; light < start + count; light++) {
    if (!wallLightActive(view, light)) { leds[light] = Pixel(0, 0, 0); continue; }
    const int position = static_cast<int>(wallUnit(view, light) * (kWallLineSamples - 1) * 256.0f + 0.5f);
    int sample = (position >> 8) - slice.first;
    int part = position & 0xff;
    if (sample < 0) { sample = 0; part = 0; }
    if (sample >= slice.count - 1) { sample = slice.count - 1; part = 0; }
    const Pixel& a = line[sample];
    if (part == 0) { leds[light] = a; continue; }
    const Pixel& b = line[sample + 1];
    const auto mix = [part](int from, int to) {
      return static_cast<uint8_t>(from + (((to - from) * part + 128) >> 8));
    };
    leds[light] = Pixel(mix(a.r, b.r), mix(a.g, b.g), mix(a.b, b.b));
  }
}

// Lights the artwork does not hold stay dark.
template <typename Pixel>
inline void wallDarkenInactive(const WallView& view, Pixel* leds, uint32_t start, uint32_t count) {
  for (uint32_t light = start; light < start + count; light++) {
    if (!wallLightActive(view, light)) leds[light] = Pixel(0, 0, 0);
  }
}

}  // namespace lightweaver
