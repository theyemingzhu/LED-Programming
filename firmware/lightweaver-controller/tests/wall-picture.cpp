// Host side of wall-picture.mjs: several "cards" side by side, each drawn by
// the shipped pattern renderer from its own table and its own place on the
// wall, against one imagined card that holds every light of the wall.

#include <cassert>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <limits>
#include <string>
#include <vector>

#include "LightweaverPatternBank.h"
#include "LightweaverPatterns.h"
#include "LightweaverShapeMap.h"
#include "LightweaverSignatureBank.h"
#include "LightweaverWallPicture.h"

using namespace lightweaver;

KaleidoscopeSample sampleKaleidoscope(const KaleidoscopeMappingConfig*, uint16_t) { return KaleidoscopeSample{}; }

namespace {
NativeRecipe testShape, testJourney, testLayered, testSparkle;
bool recipeIs(const char* id, const char* name) { return std::strcmp(id, name) == 0; }
}  // namespace
namespace lightweaver {
const NativeRecipe* findNativeRecipe(const char* id) {
  if (recipeIs(id, "test-shape")) return &testShape;
  if (recipeIs(id, "test-journey")) return &testJourney;
  if (recipeIs(id, "test-layered")) return &testLayered;
  if (recipeIs(id, "test-sparkle")) return &testSparkle;
  return nullptr;
}
}  // namespace lightweaver

namespace {

constexpr uint16_t kSide = 12;            // lights along each side of a square
constexpr uint16_t kLights = kSide * kSide;
constexpr uint8_t kCards = 3;
constexpr float kThird = 1.0f / 3.0f;

const char* const kFirstLooks[] = {
    "aurora", "custom-color", "ember", "plasma", "fire", "ocean", "ripple", "lava", "rainbow", "sparkle",
    "breathe", "warm-fade", "meteor", "chase", "scanner", "candle", "lightning", "neon", "matrix", "heartbeat",
    "stained", "confetti", "warp", "pulse-ring", "blocks", "bloom", "calm", "drift", "sunset", "twinkle",
    "wave"};

std::vector<std::string> everyLook() {
  std::vector<std::string> ids(std::begin(kFirstLooks), std::end(kFirstLooks));
  for (uint8_t i = 0; i < kBankPatternCount; i++) ids.push_back(bankPatternId(i));
  for (uint8_t i = 0; i < kSignaturePatternCount; i++) ids.push_back(signaturePatternId(i));
  for (const char* id : {"test-shape", "test-layered", "test-sparkle", "warm-white"}) ids.push_back(id);
  return ids;
}

// A square filled by rows, the way a piece's own table is: its box is 0..1.
float ownX(uint16_t light) { return float(light % kSide) / float(kSide - 1); }
float ownY(uint16_t light) { return float(light / kSide) / float(kSide - 1); }

void loadSquare() {
  ShapePixel* px = static_cast<ShapePixel*>(std::malloc(sizeof(ShapePixel) * kLights));
  for (uint16_t i = 0; i < kLights; i++) px[i] = shapePixelFromXY(ownX(i), ownY(i));
  shapeMapSwap(px, kLights, "square", 1);
}

void loadWholeWall() {
  const uint16_t total = kLights * kCards;
  ShapePixel* px = static_cast<ShapePixel*>(std::malloc(sizeof(ShapePixel) * total));
  for (uint16_t i = 0; i < total; i++) {
    const uint16_t light = i % kLights;
    px[i] = shapePixelFromXY((float(i / kLights) + ownX(light)) * kThird, ownY(light) * kThird);
  }
  shapeMapSwap(px, total, "whole", 1);
}

WallPlace placeAt(float x, float y, float s, float w, float h) {
  WallPlace p;
  p.x = x; p.y = y; p.s = s; p.w = w; p.h = h; p.set = true;
  return p;
}
WallPlace cardPlace(uint8_t card) { return placeAt(card * kThird, 0.0f, kThird, 1.0f, kThird); }

WallView viewFor(const WallPlace& place, uint16_t lights) {
  const ShapeMapState& table = shapeMapState();
  WallView view;
  assert(wallViewPrepare(place, table.pixels, table.count, lights, table.spanX, table.spanY, view));
  return view;
}

// What renderWallZone in main.cpp does with one range.
void drawOnWall(const String& look, const WallView& view, const PatternModifiers& mods, CRGB* leds,
                uint16_t start, uint16_t count) {
  const WallDrawing drawing = wallDrawingFor(look);
  assert(drawing != WallDrawing::Own);
  PatternCoordinateContext context;
  if (drawing == WallDrawing::Line) {
    static CRGB line[kWallLineSamples];
    const WallSlice slice = wallLineSlice(view);
    context.logicalStart = slice.first;
    context.logicalCount = kWallLineSamples;
    assert(renderProceduralPattern(look, line, slice.count, mods.patternClockMs, mods, &context) ||
           renderPresetPattern(look, line, slice.count, mods.patternClockMs, mods));
    wallSampleLine(view, slice, line, leds, start, count);
    return;
  }
  context.wall = &view;
  context.globalStart = start;
  assert(renderProceduralPattern(look, leds + start, count, mods.patternClockMs, mods, &context));
  wallDarkenInactive(view, leds, start, count);
}

int sum(const CRGB& c) { return c.r + c.g + c.b; }
int apart(const CRGB& a, const CRGB& b) {
  return std::max(std::abs(int(a.r) - b.r), std::max(std::abs(int(a.g) - b.g), std::abs(int(a.b) - b.b)));
}

PatternModifiers at(uint32_t ms) {
  PatternModifiers mods;
  mods.hasPatternClock = true;
  mods.patternClockMs = ms;
  mods.customBreathe = true;
  return mods;
}

void makeRecipes() {
  testShape.kind = NativeRecipeKind::Shape;
  testShape.shape.shapeId = kShapeRingTide;
  for (uint8_t i = 0; i < LW_SHAPE_RECIPE_PARAMS; i++) testShape.shape.params[i] = shapePatternParamDefault(kShapeRingTide, i);
  testJourney.kind = NativeRecipeKind::ColorJourney;
  testLayered.kind = NativeRecipeKind::Layered;
  testLayered.layerCount = 1;
  testSparkle = testLayered;
  testSparkle.layers[0].source = RecipeSourceNode::HashSparkle;
  for (NativeRecipe* recipe : {&testShape, &testLayered, &testSparkle}) {
    recipe->palette[0] = RecipeColor{255, 60, 10};
    recipe->palette[1] = RecipeColor{10, 90, 255};
    recipe->paletteCount = 2;
  }
}

void checksAPlace() {
  assert(wallPlaceValid(placeAt(0, 0, 1, 1, 1)));
  assert(!wallPlaceValid(placeAt(-0.01f, 0, 1, 1, 1)));
  assert(!wallPlaceValid(placeAt(0, 0, 0, 1, 1)));
  assert(!wallPlaceValid(placeAt(0, 0, 1.01f, 1, 1)));
  assert(!wallPlaceValid(placeAt(0, 0, 1, 0, 1)));
  assert(!wallPlaceValid(placeAt(0, 0, 1, 1, 1.5f)));
  assert(!wallPlaceValid(placeAt(std::numeric_limits<float>::quiet_NaN(), 0, 1, 1, 1)));
  assert(!wallPlaceValid(placeAt(0, std::numeric_limits<float>::infinity(), 1, 1, 1)));
  // The same edge the message promises: x + s * span may pass w by 0.001.
  assert(wallPlaceFits(placeAt(0.5f, 0, 0.5f, 1, 1), 1, 1));
  assert(wallPlaceFits(placeAt(0.5009f, 0, 0.5f, 1, 1), 1, 1));
  assert(!wallPlaceFits(placeAt(0.502f, 0, 0.5f, 1, 1), 1, 1));
  assert(!wallPlaceFits(placeAt(0, 0.9f, 0.5f, 1, 1), 1, 1));
  assert(wallPlaceFits(placeAt(0, 0.9f, 0.5f, 1, 1), 1, 0.2f));

  uint8_t blob[kWallBlobBytes];
  const WallPlace place = placeAt(0.125f, 0.25f, 0.3f, 0.9f, 0.5f);
  wallPlaceWrite(place, blob);
  assert(wallPlaceSame(wallPlaceRead(blob, sizeof(blob)), place));
  assert(!wallPlaceRead(blob, sizeof(blob) - 1).set);
  assert(!wallPlaceRead(nullptr, 0).set);
  blob[3] = 2;
  assert(!wallPlaceRead(blob, sizeof(blob)).set);
  wallPlaceWrite(placeAt(0, 0, -1, 1, 1), blob);
  assert(!wallPlaceRead(blob, sizeof(blob)).set);

  // No table, a table too short, or a table that no longer fits: its own look.
  WallView view;
  ShapePixel px[4] = {};
  assert(!wallViewPrepare(place, nullptr, 0, 4, 1, 1, view));
  assert(!wallViewPrepare(place, px, 3, 4, 1, 1, view));
  assert(!wallViewPrepare(WallPlace{}, px, 4, 4, 1, 1, view));
  assert(!wallViewPrepare(placeAt(0.8f, 0, 0.5f, 1, 1), px, 4, 4, 1, 1, view));
}

// A moment lightning strikes, which is seldom.
uint32_t strikeMs() {
  loadSquare();
  std::vector<CRGB> leds(kLights);
  for (uint32_t ms = 0; ms < 60000; ms += 110) {
    assert(renderProceduralPattern("lightning", leds.data(), kLights, ms, at(ms)));
    for (const CRGB& c : leds) if (sum(c)) return ms;
  }
  assert(false);
  return 0;
}

// Every look, three cards against one: the same color for every light, so no
// seam at the joins. A light's number is set aside here (it only picks sparks).
void threeCardsAreOnePicture() {
  const PatternModifiers moments[] = {at(0), at(7300), at(754321), at(86400123), at(strikeMs())};
  int lineLooks = 0, lightLooks = 0;
  for (const std::string& id : everyLook()) {
    const String look(id.c_str());
    (wallDrawingFor(look) == WallDrawing::Line ? lineLooks : lightLooks)++;
    int worst = 0, brightest = 0;
    for (const PatternModifiers& mods : moments) {
      std::vector<CRGB> whole(kLights * kCards), piece(kLights);
      loadWholeWall();
      WallView all = viewFor(placeAt(0, 0, 1, 1, kThird), kLights * kCards);
      all.indexOffset = 0;
      drawOnWall(look, all, mods, whole.data(), 0, kLights * kCards);
      loadSquare();
      std::vector<CRGB> before;
      for (uint8_t card = 0; card < kCards; card++) {
        WallView view = viewFor(cardPlace(card), kLights);
        view.indexOffset = uint16_t(card * kLights);
        // In two ranges, as a piece with two strips has it.
        drawOnWall(look, view, mods, piece.data(), 0, 50);
        drawOnWall(look, view, mods, piece.data(), 50, kLights - 50);
        for (uint16_t i = 0; i < kLights; i++) {
          worst = std::max(worst, apart(piece[i], whole[card * kLights + i]));
          brightest = std::max(brightest, sum(piece[i]));
        }
        // The pieces touch: the last column of one is the first of the next.
        if (card && wallDrawingFor(look) == WallDrawing::Line) {
          for (uint16_t row = 0; row < kSide; row++) {
            assert(apart(before[row * kSide + kSide - 1], piece[row * kSide]) <= 3);
          }
        }
        before = piece;
      }
    }
    if (worst > 3) std::fprintf(stderr, "%s: a light is %d apart from the one picture\n", id.c_str(), worst);
    assert(worst <= 3);
    if (brightest == 0) std::fprintf(stderr, "%s stays dark\n", id.c_str());
    assert(brightest > 0);
  }
  std::printf("wall: %d looks on the wall's line, %d light by light, three cards equal one\n", lineLooks, lightLooks);
}

// Without the wall the same three cards would each start over.
void aloneTheyDoNotMatch() {
  std::vector<CRGB> left(kLights), right(kLights);
  loadSquare();
  drawOnWall("rainbow", viewFor(cardPlace(0), kLights), at(9000), left.data(), 0, kLights);
  drawOnWall("rainbow", viewFor(cardPlace(2), kLights), at(9000), right.data(), 0, kLights);
  int different = 0;
  for (uint16_t i = 0; i < kLights; i++) different += apart(left[i], right[i]) > 30;
  assert(different > kLights / 2);
}

void saysHowEachLookIsDrawn() {
  for (const char* spark : kWallSparkLooks) assert(wallDrawingFor(spark) == WallDrawing::Lights);
  for (const char* line : {"aurora", "ocean", "fire", "meteor", "warm-white", "off", "test-layered"}) {
    assert(wallDrawingFor(line) == WallDrawing::Line);
  }
  assert(wallDrawingFor("test-shape") == WallDrawing::Lights);
  assert(wallDrawingFor("test-sparkle") == WallDrawing::Lights);
  assert(wallDrawingFor("test-journey") == WallDrawing::Own);
  assert(wallDrawingFor("nothing-by-this-name") == WallDrawing::Own);
}

// A spark is one light, not a column, and two pieces do not spark alike.
void sparksStaySingle() {
  loadSquare();
  const WallView left = viewFor(cardPlace(0), kLights), right = viewFor(cardPlace(1), kLights);
  assert(left.indexOffset != right.indexOffset);
  for (const char* id : kWallSparkLooks) {
    int singles = 0, alike = 0, lit = 0;
    for (uint32_t ms = 1000; ms < 21000; ms += 333) {
      std::vector<CRGB> a(kLights), b(kLights);
      drawOnWall(id, left, at(ms), a.data(), 0, kLights);
      drawOnWall(id, right, at(ms), b.data(), 0, kLights);
      for (uint16_t i = 0; i < kLights - kSide; i++) {
        if (sum(a[i]) > 90) lit++;
        if (apart(a[i], a[i + kSide]) > 40) singles++;
        if (sum(a[i]) > 90 && a[i] == b[i]) alike++;
      }
    }
    if (std::strcmp(id, "lightning") == 0) continue;  // whole strikes, some of them far between
    if (!(singles > 20 && alike * 2 < lit)) std::fprintf(stderr, "%s singles %d alike %d lit %d\n", id, singles, alike, lit);
    assert(singles > 20);
    assert(alike * 2 < lit);
  }
}

void lightsNotInTheArtworkStayDark() {
  loadSquare();
  WallView view = viewFor(cardPlace(1), kLights);
  std::vector<ShapePixel> px(view.places, view.places + kLights);
  px[7] = ShapePixel{-1.0f, -1.0f, 0.0f, 0.0f};
  view.places = px.data();
  for (const char* look : {"warm-white", "sparkle"}) {
    std::vector<CRGB> leds(kLights, CRGB(9, 9, 9));
    drawOnWall(look, view, at(5000), leds.data(), 0, kLights);
    assert(sum(leds[7]) == 0);
  }
}

// Only the piece's own part of the line is drawn, whatever its size.
void drawsOnlyItsPart() {
  loadSquare();
  int drawn = 0;
  for (uint8_t card = 0; card < kCards; card++) {
    const WallSlice slice = wallLineSlice(viewFor(cardPlace(card), kLights));
    assert(slice.first + slice.count <= kWallLineSamples);
    drawn += slice.count;
  }
  assert(drawn >= kWallLineSamples && drawn <= kWallLineSamples + 3 * kCards);
  const WallSlice tiny = wallLineSlice(viewFor(placeAt(1.0f, 0, 0.0001f, 1, 1), kLights));
  assert(tiny.count >= 1 && tiny.first + tiny.count == kWallLineSamples);
}

}  // namespace

int main() {
  makeRecipes();
  checksAPlace();
  saysHowEachLookIsDrawn();
  threeCardsAreOnePicture();
  aloneTheyDoNotMatch();
  sparksStaySingle();
  lightsNotInTheArtworkStayDark();
  drawsOnlyItsPart();
  std::printf("wall-picture host test passed\n");
}
