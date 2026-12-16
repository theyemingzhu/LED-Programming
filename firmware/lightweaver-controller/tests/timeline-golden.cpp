// Host test: the card's Timeline arithmetic and player against the shared
// worked cases in lightweaver/src/lib/timeline.golden.json (docs/timeline.md
// section 2). The file is read at run time; no value is copied by hand.
//
// What maps onto the card and how:
//   ease, brightness, shuffle      the integer functions, case by case
//   shuffleWalks                   the player's own pass advance
//   momentsFromPlaylist            lwTimelinePlayedFadeMs, lengths and starts
//   states with tMs                a player started at 0 and ticked once at tMs
//   states with goto               a player started on `from`, sent to `to`
//   skipTwiceOnOneArrangement      the layer mixes, frame by frame, through two skips
// For every state the card checks index, localMs, outgoingIndex,
// outgoingLocalMs, mode, showing, pictureAmount, darkScale, sameComp,
// brightnessLevel, pass, position and every layer's swatch, from and amount.
// "Same comp" is Studio's groupingId here; on the card it is "zone-look looks
// on the same zone set", which the main firmware computes into compKey.
#include <algorithm>
#include <cstdlib>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <functional>
#include <map>
#include <sstream>
#include <string>
#include <vector>

#include <ArduinoJson.h>

#include "LightweaverTimeline.h"
#include "LightweaverTimelineDecode.h"

static int checks = 0;
static int failures = 0;
static std::string current;

#define CHECK_EQ(actual, expected)                                                          \
  do {                                                                                      \
    const long long a_ = static_cast<long long>(actual);                                    \
    const long long e_ = static_cast<long long>(expected);                                  \
    checks++;                                                                               \
    if (a_ != e_) {                                                                         \
      failures++;                                                                           \
      std::fprintf(stderr, "FAILED [%s] %s: got %lld, want %lld\n", current.c_str(), #actual, a_, e_); \
    }                                                                                       \
  } while (0)

#define CHECK_STR(actual, expected)                                                         \
  do {                                                                                      \
    const std::string a_ = (actual);                                                        \
    const std::string e_ = (expected);                                                      \
    checks++;                                                                               \
    if (a_ != e_) {                                                                         \
      failures++;                                                                           \
      std::fprintf(stderr, "FAILED [%s] %s: got \"%s\", want \"%s\"\n", current.c_str(), #actual, a_.c_str(), e_.c_str()); \
    }                                                                                       \
  } while (0)

static const char* kindName(uint8_t kind) {
  return kind == LW_FADE_DARK ? "dark" : kind == LW_FADE_CUT ? "cut" : "blend";
}

static const char* modeName(uint8_t mode) {
  switch (mode) {
    case LW_TIMELINE_LAYERS: return "layers";
    case LW_TIMELINE_HELD: return "held";
    case LW_TIMELINE_DARK: return "dark";
    default: return "steady";
  }
}

// ---- integer functions --------------------------------------------------------

static void easeCases(JsonArrayConst cases) {
  for (JsonObjectConst c : cases) {
    const long long elapsed = c["elapsedMs"].as<long long>();
    current = "ease " + std::to_string(elapsed) + "/" + std::to_string(c["fadeMs"].as<long long>());
    // The card's clock is unsigned; a negative elapsed time is "not started".
    const uint32_t cardElapsed = elapsed < 0 ? 0 : static_cast<uint32_t>(elapsed);
    CHECK_EQ(lwTimelineEase8(cardElapsed, c["fadeMs"].as<uint32_t>()), c["expected"].as<int>());
  }
}

static std::vector<LwTimelinePoint> pointsOf(JsonArrayConst list) {
  std::vector<LwTimelinePoint> points;
  for (JsonObjectConst p : list) {
    LwTimelinePoint point;
    point.atMs = p["atMs"].as<uint32_t>();
    point.level = p["level"].as<uint8_t>();
    points.push_back(point);
  }
  return points;
}

static void brightnessCases(JsonArrayConst cases) {
  for (JsonObjectConst c : cases) {
    current = std::string("brightness: ") + (c["name"] | "");
    std::vector<LwTimelinePoint> points = pointsOf(c["points"].as<JsonArrayConst>());
    CHECK_EQ(lwTimelineBrightnessLevelAt(points.empty() ? nullptr : points.data(),
                                         static_cast<uint8_t>(points.size()), c["tMs"].as<uint32_t>()),
             c["expected"].as<int>());
  }
}

static void shuffleCases(JsonArrayConst cases) {
  for (JsonObjectConst c : cases) {
    const uint8_t count = c["count"].as<uint8_t>();
    current = "shuffle count " + std::to_string(count) + " pass " + std::to_string(c["passIndex"].as<int>()) +
              " seed " + std::to_string(c["seed"].as<uint32_t>());
    uint8_t order[LW_TIMELINE_MAX_MOMENTS] = {};
    lwTimelineShuffleOrder(count, c["passIndex"].as<uint32_t>(), c["seed"].as<uint32_t>(),
                           static_cast<int16_t>(c["lastOfPreviousPass"].as<int>()), order);
    JsonArrayConst expected = c["expected"].as<JsonArrayConst>();
    CHECK_EQ(expected.size(), count);
    for (uint8_t i = 0; i < count; i++) CHECK_EQ(order[i], expected[i].as<int>());
  }
}

// Each pass of the player's own order, advanced the way the timer advances it.
static void shuffleWalks(JsonArrayConst walks) {
  for (JsonObjectConst w : walks) {
    const uint8_t count = w["count"].as<uint8_t>();
    current = "shuffle walk count " + std::to_string(count) + " seed " + std::to_string(w["seed"].as<uint32_t>());
    LwTimelinePlayer player;
    lwTimelineReset(player, count, LW_TIMELINE_END_SHUFFLE, w["seed"].as<uint32_t>());
    for (JsonArrayConst order : w["orders"].as<JsonArrayConst>()) {
      for (uint8_t i = 0; i < count; i++) CHECK_EQ(player.order[i], order[i].as<int>());
      player.position = static_cast<uint8_t>(count - 1);
      CHECK_EQ(lwTimelineAdvancePosition(player), 0);
    }
  }
}

static void momentsFromPlaylist(JsonArrayConst cases) {
  for (JsonObjectConst c : cases) {
    current = std::string("moments: ") + (c["name"] | "");
    const uint32_t playlistFade = c["timing"]["fadeMs"].isNull() ? 1500u : c["timing"]["fadeMs"].as<uint32_t>();
    std::vector<JsonObjectConst> expected;
    for (JsonObjectConst m : c["expected"]["moments"].as<JsonArrayConst>()) expected.push_back(m);
    size_t index = 0;
    uint32_t start = 0;
    for (JsonObjectConst entry : c["playlist"].as<JsonArrayConst>()) {
      if (entry["enabled"].is<bool>() && !entry["enabled"].as<bool>()) continue;
      const uint32_t length = (entry["dwellSeconds"] | 30u) * 1000u;
      uint8_t kind = LW_FADE_BLEND;
      uint32_t wanted = playlistFade;
      if (!entry["fade"].isNull()) {
        lwTimelineFadeKindFrom(entry["fade"]["kind"] | "blend", kind);
        wanted = entry["fade"]["ms"] | 0u;
      }
      if (index >= expected.size()) { CHECK_EQ(index, expected.size() - 1); break; }
      JsonObjectConst want = expected[index];
      CHECK_EQ(start, want["startMs"].as<uint32_t>());
      CHECK_EQ(length, want["lengthMs"].as<uint32_t>());
      CHECK_EQ(lwTimelinePlayedFadeMs(wanted, kind, length), want["fadeMs"].as<uint32_t>());
      CHECK_STR(kindName(kind), want["fadeKind"].as<const char*>());
      start += length;
      index++;
    }
    CHECK_EQ(index, expected.size());
    CHECK_EQ(start, c["expected"]["lengthMs"].as<uint32_t>());
    uint8_t end = LW_TIMELINE_END_REPEAT;
    if (!c["timing"]["end"].isNull()) lwTimelineEndFrom(c["timing"]["end"].as<const char*>(), end);
    CHECK_STR(lwTimelineEndName(end), c["expected"]["end"].as<const char*>());
  }
}

// ---- states -------------------------------------------------------------------

struct CaseLayer {
  std::string id;
  std::string swatch;  // "" = no swatch of its own
  bool hasSwatch = false;
};

struct CaseTables {
  std::vector<LwTimelineMoment> moments;
  std::vector<LwTimelinePoint> points;
  std::vector<LwTimelineCue> cues;
  std::vector<std::string> cueSwatch;
  std::vector<std::vector<CaseLayer>> layers;  // per Moment, in its own order
  std::vector<std::string> ids;
  std::map<std::string, uint8_t> zones;        // layer id -> zone index
};

static void buildTables(JsonArrayConst moments, CaseTables& t) {
  std::map<std::string, int16_t> groupings;
  for (JsonObjectConst m : moments) {
    LwTimelineMoment moment;
    moment.lengthMs = m["lengthMs"].as<uint32_t>();
    moment.fadeMs = m["fadeMs"].as<uint32_t>();
    lwTimelineFadeKindFrom(m["fadeKind"] | "blend", moment.fadeKind);
    if (std::strcmp(m["type"] | "", "comp") == 0) {
      const std::string grouping = m["groupingId"] | "";
      if (!groupings.count(grouping)) groupings[grouping] = static_cast<int16_t>(groupings.size());
      moment.compKey = groupings[grouping];
    }
    std::vector<CaseLayer> layers;
    for (JsonObjectConst l : m["layers"].as<JsonArrayConst>()) {
      CaseLayer layer;
      layer.id = l["layerId"] | "";
      layer.hasSwatch = l["swatchId"].is<const char*>();
      layer.swatch = layer.hasSwatch ? l["swatchId"].as<const char*>() : "";
      if (!t.zones.count(layer.id)) t.zones[layer.id] = static_cast<uint8_t>(t.zones.size());
      layers.push_back(layer);
    }
    moment.pointStart = static_cast<uint8_t>(t.points.size());
    for (const LwTimelinePoint& point : pointsOf(m["brightness"].as<JsonArrayConst>())) t.points.push_back(point);
    moment.pointCount = static_cast<uint8_t>(t.points.size() - moment.pointStart);
    // Cues sorted by time, keeping their order at equal times (as the card
    // sorts them when it builds the table).
    std::vector<JsonObjectConst> changes;
    for (JsonObjectConst c : m["changes"].as<JsonArrayConst>()) changes.push_back(c);
    std::stable_sort(changes.begin(), changes.end(), [](JsonObjectConst a, JsonObjectConst b) {
      return a["atMs"].as<uint32_t>() < b["atMs"].as<uint32_t>();
    });
    moment.cueStart = static_cast<uint8_t>(t.cues.size());
    for (JsonObjectConst c : changes) {
      const std::string layerId = c["layerId"] | "";
      if (!t.zones.count(layerId)) t.zones[layerId] = static_cast<uint8_t>(t.zones.size());
      LwTimelineCue cue;
      cue.atMs = c["atMs"].as<uint32_t>();
      cue.fadeMs = c["fadeMs"].as<uint32_t>();
      cue.zone = t.zones[layerId];
      t.cues.push_back(cue);
      t.cueSwatch.push_back(c["swatchId"].is<const char*>() ? c["swatchId"].as<const char*>() : "");
    }
    moment.cueCount = static_cast<uint8_t>(t.cues.size() - moment.cueStart);
    t.moments.push_back(moment);
    t.layers.push_back(layers);
    t.ids.push_back(m["id"] | "");
  }
}

// The swatch a reference plays on a zone; false when it has none.
static bool swatchOf(const CaseTables& t, LwLayerRef ref, uint8_t zone, std::string& out) {
  if (ref.cue != LW_TIMELINE_OWN_LOOK) {
    out = t.cueSwatch[ref.cue];
    return !out.empty();
  }
  for (const CaseLayer& layer : t.layers[ref.moment]) {
    if (t.zones.at(layer.id) != zone) continue;
    out = layer.swatch;
    return layer.hasSwatch;
  }
  return false;
}

static void checkState(const CaseTables& t, const LwTimelinePlayer& player, uint32_t nowMs,
                       JsonObjectConst want, bool checkPass) {
  const LwTimelineState s = lwTimelinePlayerState(player, t.moments.data(),
                                                  t.points.empty() ? nullptr : t.points.data(), nowMs);
  CHECK_EQ(s.index, want["index"].as<int>());
  CHECK_STR(t.ids[s.index], want["moment"].as<const char*>());
  CHECK_EQ(s.localMs, want["localMs"].as<uint32_t>());
  CHECK_EQ(s.outgoingIndex, want["outgoingIndex"].as<int>());
  CHECK_EQ(s.outgoingLocalMs, want["outgoingLocalMs"].as<uint32_t>());
  CHECK_STR(modeName(s.mode), want["mode"].as<const char*>());
  CHECK_STR(s.showingOut ? "out" : "in", want["showing"].as<const char*>());
  CHECK_EQ(s.pictureAmount, want["pictureAmount"].as<int>());
  CHECK_EQ(s.darkScale, want["darkScale"].as<int>());
  CHECK_EQ(s.sameComp, want["sameComp"].as<bool>());
  CHECK_EQ(s.brightnessLevel, want["brightnessLevel"].as<int>());
  if (checkPass) {
    CHECK_EQ(player.pass, want["pass"].as<uint32_t>());
    CHECK_EQ(player.position, want["position"].as<int>());
  }

  JsonObjectConst wantLayers = want["layers"].as<JsonObjectConst>();
  CHECK_EQ(wantLayers.size(), t.layers[s.index].size());
  for (const CaseLayer& layer : t.layers[s.index]) {
    const uint8_t zone = t.zones.at(layer.id);
    LwLayerRef startFrom;
    bool hasStartFrom = false;
    if (s.useFrom && s.outgoingIndex >= 0) {
      startFrom = lwTimelineLayerTargetAt(t.moments.data(), t.cues.data(), static_cast<uint8_t>(s.outgoingIndex),
                                          zone, s.outgoingLocalMs);
      std::string fromSwatch;
      hasStartFrom = swatchOf(t, startFrom, zone, fromSwatch);
    }
    const auto sameLook = [&](LwLayerRef a, LwLayerRef b) {
      std::string sa, sb;
      const bool ha = swatchOf(t, a, zone, sa);
      const bool hb = swatchOf(t, b, zone, sb);
      return ha == hb && sa == sb;
    };
    const LwTimelineLayerState layerState = lwTimelineLayerState(
        t.moments.data(), t.cues.data(), s.index, zone, s.localMs, s.fadeMs, s.localMs,
        hasStartFrom, startFrom, sameLook);
    current += " / layer " + layer.id;
    JsonObjectConst w = wantLayers[layer.id].as<JsonObjectConst>();
    std::string target;
    swatchOf(t, layerState.target, zone, target);
    CHECK_STR(target, w["swatchId"].is<const char*>() ? w["swatchId"].as<const char*>() : "");
    std::string from;
    if (layerState.mixing) swatchOf(t, layerState.from, zone, from);
    CHECK_STR(from, w["fromSwatchId"].is<const char*>() ? w["fromSwatchId"].as<const char*>() : "");
    CHECK_EQ(layerState.amount, w["amount"].as<int>());
    current.erase(current.rfind(" / layer "));
  }
}

static void stateCases(JsonArrayConst cases, int& covered) {
  for (JsonObjectConst c : cases) {
    current = std::string("state: ") + (c["name"] | "");
    CaseTables t;
    buildTables(c["moments"].as<JsonArrayConst>(), t);
    LwTimelinePlayer player;
    uint8_t end = LW_TIMELINE_END_REPEAT;
    lwTimelineEndFrom(c["end"] | "repeat", end);
    lwTimelineReset(player, static_cast<uint8_t>(t.moments.size()), end, c["seed"] | 1u);
    if (!c["goto"].isNull()) {
      JsonObjectConst go = c["goto"].as<JsonObjectConst>();
      // Moment `from.index` has played `from.localMs`, then the owner goes to `to`.
      const uint32_t pressAt = go["from"]["localMs"].as<uint32_t>();
      lwTimelineStart(player, go["from"]["index"].as<uint8_t>(), 0);
      // `from.level`, when given, is the level the lights were at (a skip
      // during a fade); the card passes what it last showed.
      const int16_t shownLevel = go["from"]["level"].isNull() ? -1 : go["from"]["level"].as<int16_t>();
      lwTimelineGoto(player, t.moments.data(), go["to"].as<uint8_t>(), pressAt, false, shownLevel);
      checkState(t, player, pressAt + go["elapsedMs"].as<uint32_t>(), c["expected"].as<JsonObjectConst>(), false);
    } else {
      const uint32_t tMs = c["tMs"].as<uint32_t>();
      lwTimelineStart(player, 0, 0);
      lwTimelineTick(player, t.moments.data(), tMs);
      checkState(t, player, tMs, c["expected"].as<JsonObjectConst>(), true);
    }
    covered++;
  }
}

// ---- player behaviour the golden file does not cover --------------------------

static void playbackHelpers() {
  current = "the held-picture mix: 255 keeps the live frame, 0 shows the held one";
  uint8_t live[4] = {200, 0, 100, 255};
  const uint8_t held[4] = {0, 200, 100, 0};
  lwTimelineMixBytes(live, held, 4, 255);
  CHECK_EQ(live[0], 200);
  CHECK_EQ(live[3], 255);
  lwTimelineMixBytes(live, held, 4, 128);
  CHECK_EQ(live[0], lwTimelineMix8(0, 200, 128));
  CHECK_EQ(live[1], lwTimelineMix8(200, 0, 128));
  CHECK_EQ(live[2], 100);
  uint8_t again[2] = {10, 20};
  const uint8_t under[2] = {90, 80};
  lwTimelineMixBytes(again, under, 2, 0);
  CHECK_EQ(again[0], 90);
  CHECK_EQ(again[1], 80);

  current = "layer changes fall due in time order and only once";
  LwTimelineCue cues[3];
  cues[0].atMs = 0;
  cues[1].atMs = 4000;
  cues[2].atMs = 4000;
  CHECK_EQ(lwTimelineCuesDue(cues, 3, 0, 0), 1);
  CHECK_EQ(lwTimelineCuesDue(cues, 3, 1, 3999), 1);
  CHECK_EQ(lwTimelineCuesDue(cues, 3, 1, 4000), 3);
  CHECK_EQ(lwTimelineCuesDue(cues, 3, 3, 90000), 3);
  CHECK_EQ(lwTimelineCuesDue(cues, 0, 0, 90000), 0);
}

static void playerBehaviour() {
  LwTimelineMoment moments[3];
  for (LwTimelineMoment& m : moments) {
    m.lengthMs = 10000;
    m.fadeMs = 2000;
  }
  LwTimelinePlayer player;

  current = "stay stops the timer, carry on resumes it where it stopped";
  lwTimelineReset(player, 3, LW_TIMELINE_END_REPEAT);
  lwTimelineStart(player, 0, 1000);
  lwTimelineStay(player, moments, 5000);
  CHECK_EQ(lwTimelineElapsed(player, moments, 60000), 4000);
  CHECK_EQ(lwTimelineTick(player, moments, 60000), 0);
  lwTimelineCarryOn(player, 60000);
  CHECK_EQ(lwTimelineElapsed(player, moments, 61000), 5000);
  CHECK_EQ(lwTimelineTick(player, moments, 66000), 1);
  CHECK_EQ(lwTimelineCurrent(player), 1);
  CHECK_EQ(lwTimelineElapsed(player, moments, 66000), 0);

  current = "a fade keeps moving through a Stay";
  lwTimelineReset(player, 3, LW_TIMELINE_END_REPEAT);
  lwTimelineStart(player, 0, 0);
  lwTimelineTick(player, moments, 10000);
  lwTimelineStay(player, moments, 10500);
  {
    const LwTimelineState s = lwTimelinePlayerState(player, moments, nullptr, 12000);
    CHECK_EQ(s.localMs, 500);
    CHECK_EQ(s.mode, LW_TIMELINE_STEADY);
    CHECK_EQ(s.pictureAmount, 255);
  }

  current = "goto keeps a stopped timer stopped and still fades";
  lwTimelineReset(player, 3, LW_TIMELINE_END_REPEAT);
  lwTimelineStart(player, 0, 0);
  lwTimelineStay(player, moments, 3000);
  lwTimelineGoto(player, moments, 2, 4000);
  CHECK_EQ(player.running, 0);
  {
    const LwTimelineState s = lwTimelinePlayerState(player, moments, nullptr, 4500);
    CHECK_EQ(s.index, 2);
    CHECK_EQ(s.localMs, 0);
    CHECK_EQ(s.outgoingIndex, 0);
    CHECK_EQ(s.outgoingLocalMs, 3000);
    CHECK_EQ(s.fadeMs, LW_TIMELINE_GOTO_FADE_MS);
    CHECK_EQ(s.pictureAmount, lwTimelineEase8(500, 1000));
  }

  current = "next goes to the next Moment and keeps playing; it wraps to the first";
  lwTimelineReset(player, 3, LW_TIMELINE_END_REPEAT);
  lwTimelineStart(player, 2, 0);
  lwTimelineNext(player, moments, 4000);
  CHECK_EQ(lwTimelineCurrent(player), 0);
  CHECK_EQ(player.running, 1);
  CHECK_EQ(player.outgoing.index, 2);
  CHECK_EQ(player.outgoing.localMs, 4000);
  CHECK_EQ(player.fadeOverride.ms, 1000);
  lwTimelinePrevious(player, moments, 5000);
  CHECK_EQ(lwTimelineCurrent(player), 2);

  current = "a look picked outside the timeline is a foreign outgoing picture";
  lwTimelineReset(player, 3, LW_TIMELINE_END_REPEAT);
  lwTimelineStart(player, 1, 0);
  lwTimelineStay(player, moments, 2000);
  lwTimelineGoto(player, moments, 1, 9000, true);
  {
    const LwTimelineState s = lwTimelinePlayerState(player, moments, nullptr, 9500);
    CHECK_EQ(s.mode, LW_TIMELINE_HELD);
    CHECK_EQ(s.outgoingIndex, -1);
    CHECK_EQ(s.pictureAmount, lwTimelineEase8(500, 1000));
    CHECK_EQ(s.brightnessLevel, 100);
  }

  current = "hold stops on the last Moment at its end";
  lwTimelineReset(player, 3, LW_TIMELINE_END_HOLD);
  lwTimelineStart(player, 0, 0);
  CHECK_EQ(lwTimelineTick(player, moments, 99999), 1);
  CHECK_EQ(player.finished, 1);
  CHECK_EQ(lwTimelineCurrent(player), 2);
  CHECK_EQ(lwTimelineElapsed(player, moments, 500000), 10000);
  CHECK_EQ(lwTimelineTick(player, moments, 600000), 0);

  current = "a very long stall moves on but does not spin";
  lwTimelineReset(player, 3, LW_TIMELINE_END_REPEAT);
  lwTimelineStart(player, 0, 0);
  CHECK_EQ(lwTimelineTick(player, moments, 4000000000u), 1);
  CHECK_EQ(lwTimelineElapsed(player, moments, 4000000000u), 0);

  current = "millis() wrapping does not stop the timer";
  lwTimelineReset(player, 3, LW_TIMELINE_END_REPEAT);
  lwTimelineStart(player, 0, 0xFFFFF000u);
  CHECK_EQ(lwTimelineTick(player, moments, 0x00001000u), 0);
  CHECK_EQ(lwTimelineElapsed(player, moments, 0x00001000u), 0x2000);
  CHECK_EQ(lwTimelineTick(player, moments, 0xFFFFF000u + 10000u), 1);

  current = "the frame-rate guard trips after a whole slow second, not before";
  LwTimelineFpsGuard guard;
  CHECK_EQ(lwTimelineFpsGuardFrame(guard, 0), 0);
  for (uint32_t t = 60; t < 1000; t += 60) CHECK_EQ(lwTimelineFpsGuardFrame(guard, t), 0);
  CHECK_EQ(lwTimelineFpsGuardFrame(guard, 1020), 1);  // 17 frames in 1.02 s
  lwTimelineFpsGuardReset(guard);
  CHECK_EQ(lwTimelineFpsGuardFrame(guard, 2000), 0);
  for (uint32_t t = 2030; t < 3000; t += 30) CHECK_EQ(lwTimelineFpsGuardFrame(guard, t), 0);
  CHECK_EQ(lwTimelineFpsGuardFrame(guard, 3000), 0);  // 33 frames: fast enough
  lwTimelineFpsGuardReset(guard);
  lwTimelineFpsGuardFrame(guard, 0);
  CHECK_EQ(lwTimelineFpsGuardFrame(guard, 1500), 1);  // one frame that took 1.5 s

  current = "mix truncates toward zero both ways";
  CHECK_EQ(lwTimelineMix8(0, 255, 126), 126);
  CHECK_EQ(lwTimelineMix8(255, 0, 126), 129);
  CHECK_EQ(lwTimelineMix8(10, 20, 0), 10);
  CHECK_EQ(lwTimelineMix8(10, 20, 255), 20);
}

// ---- skipping twice on one arrangement: the lights never jump -------------------
//
// The card's layer mixing as main.cpp drives it: the real player, the real
// lwTimelineSwapLayers / lwTimelineApplyLayerMixes, frames every millisecond.
// Two zones of two pixels; every Moment is one comp, each zone one plain
// colour per Moment. Zone 0 changes on both skips; zone 1 changes on the
// first and keeps its look on the second while its mix still runs. At one
// frame a millisecond a 1000 ms fade moves at most 2 levels a frame, so any
// larger step is a jump. (Measured on the real card: up to 36 levels.)

static void skipTwiceOnOneArrangement() {
  static const uint8_t colour[3][2][3] = {
      {{0, 0, 0}, {0, 0, 255}},        // Moment 0
      {{255, 255, 255}, {255, 0, 0}},  // Moment 1: both zones change
      {{0, 0, 255}, {255, 0, 0}},      // Moment 2: zone 0 changes, zone 1 keeps its look
  };
  struct Ranges {
    void operator()(uint8_t zone, const std::function<void(uint32_t, uint32_t)>& fn) const { fn(zone * 2u, 2u); }
  };
  LwTimelineMoment moments[3];
  for (LwTimelineMoment& m : moments) {
    m.lengthMs = 10000;
    m.fadeMs = 2000;
    m.compKey = 0;
  }
  uint8_t live[12] = {};
  uint8_t kept[12] = {};
  uint8_t shown[12] = {};
  uint8_t showing = 0;  // the Moment whose look is selected
  uint8_t appearance[2] = {};
  auto render = [&]() {
    for (uint8_t z = 0; z < 2; z++)
      for (uint8_t p = 0; p < 2; p++) std::memcpy(live + 3 * (2 * z + p), colour[showing][z], 3);
  };

  for (const uint32_t secondSkipAt : {150u, 400u, 700u, 990u}) {
    current = "two skips " + std::to_string(secondSkipAt - 100) + " ms apart on one arrangement never jump";
    LwTimelinePlayer player;
    LwTimelineLayerMixes mixes;
    lwTimelineReset(player, 3, LW_TIMELINE_END_REPEAT);
    lwTimelineStart(player, 0, 0);
    uint32_t applied = player.generation;
    showing = 0;
    render();
    std::memcpy(shown, live, sizeof(live));
    int worst = 0;
    uint32_t worstAt = 0;
    for (uint32_t now = 1; now <= 3000; now++) {
      if (now == 100 || now == secondSkipAt) lwTimelineNext(player, moments, now);
      lwTimelineTick(player, moments, now);
      if (player.generation != applied) {
        applied = player.generation;
        const LwTimelineState state = lwTimelinePlayerState(player, moments, nullptr, now);
        CHECK_EQ(state.mode, LW_TIMELINE_LAYERS);
        lwTimelineSwapLayers(
            mixes, 2, now, player.fadeStartedAtMs, state.fadeMs, live, kept, Ranges(),
            [&](uint8_t z) { appearance[z] = showing; },
            [&]() { showing = state.index; render(); },  // like startLook, it draws
            [&](uint8_t z) {
              return std::memcmp(colour[showing][z], colour[appearance[z]][z], 3) != 0;
            });
      }
      render();
      lwTimelineApplyLayerMixes(mixes, 2, now, live, kept, Ranges());
      for (size_t i = 0; i < sizeof(live); i++) {
        const int step = std::abs(static_cast<int>(live[i]) - static_cast<int>(shown[i]));
        if (step > worst) {
          worst = step;
          worstAt = now;
        }
      }
      std::memcpy(shown, live, sizeof(live));
    }
    if (worst > 2) std::fprintf(stderr, "  [%s] worst step %d at %u ms\n", current.c_str(), worst, worstAt);
    CHECK_EQ(worst <= 2, 1);
    // Every mix finished on Moment 2's colours.
    CHECK_EQ(mixes.mask, 0);
    CHECK_EQ(lwTimelineCurrent(player), 2);
    CHECK_EQ(std::memcmp(live, colour[2][0], 3), 0);
    CHECK_EQ(std::memcmp(live + 6, colour[2][1], 3), 0);
  }

  current = "a layer that is not mixing and keeps its look is left alone";
  {
    LwTimelineLayerMixes mixes;
    uint8_t frame[12] = {9, 9, 9, 9, 9, 9, 7, 7, 7, 7, 7, 7};
    uint8_t copy[12] = {};
    lwTimelineSwapLayers(mixes, 2, 0, 0, 1000, frame, copy, Ranges(), [](uint8_t) {}, []() {},
                         [](uint8_t z) { return z == 0; });
    CHECK_EQ(mixes.mask, 1);
    CHECK_EQ(copy[0], 9);
  }
}

// ---- the root "timeline" key: decode and every refusal -------------------------

struct Resolver {
  uint32_t momentLengthMs(const char* id) const {
    if (std::strcmp(id, "comp-rings") == 0) return 120000;
    if (std::strcmp(id, "ocean") == 0) return 30000;
    return 0;
  }
  uint8_t zoneIndex(const char* momentId, const char* zoneId) const {
    if (std::strcmp(momentId, "comp-rings") != 0) return std::strcmp(zoneId, "all") == 0 ? 0 : LW_TIMELINE_NO_ZONE;
    if (std::strcmp(zoneId, "z1") == 0) return 0;
    if (std::strcmp(zoneId, "z3") == 0) return 2;
    return LW_TIMELINE_NO_ZONE;
  }
};

struct Sink {
  uint8_t endValue = 99;
  std::vector<std::string> log;
  void end(uint8_t e) { endValue = e; }
  bool fade(const char* id, uint32_t ms, uint8_t kind) {
    log.push_back(std::string("fade ") + id + " " + std::to_string(ms) + " " + kindName(kind));
    return true;
  }
  bool cue(const char* id, uint32_t at, uint8_t zone, uint32_t fadeMs, JsonObjectConst look) {
    log.push_back(std::string("cue ") + id + " " + std::to_string(at) + " " + std::to_string(zone) + " " +
                  std::to_string(fadeMs) + " " + (look["patternId"] | ""));
    return true;
  }
  bool point(const char* id, uint32_t at, uint8_t level) {
    log.push_back(std::string("point ") + id + " " + std::to_string(at) + " " + std::to_string(level));
    return true;
  }
};

static bool decode(const char* json, bool strict, Sink& sink, std::string& message) {
  JsonDocument doc;
  deserializeJson(doc, json);
  char buffer[200] = {};
  const bool ok = lwTimelineDecode(doc["timeline"].as<JsonVariantConst>(), Resolver{}, sink, strict, buffer, sizeof(buffer));
  message = buffer;
  return ok;
}

static void refusal(const char* name, const char* json, const char* sentence) {
  current = std::string("refusal: ") + name;
  Sink strictSink;
  std::string message;
  CHECK_EQ(decode(json, true, strictSink, message), 0);
  CHECK_STR(message, sentence);
  // The same JSON never stops a boot: the lenient walk skips what does not fit.
  Sink lenient;
  std::string unused;
  CHECK_EQ(decode(json, false, lenient, unused), 1);
}

static void decodeCases() {
  current = "decode: the contract's example";
  {
    Sink sink;
    std::string message;
    const char* json = R"({"timeline":{"v":1,"end":"shuffle",
      "fades":[{"id":"comp-rings","ms":20000,"kind":"blend"},{"id":"ocean","ms":5000,"kind":"cut"}],
      "cues":[{"id":"comp-rings","at":90000,"zone":"z3","fadeMs":4000,"look":{"patternId":"ocean","brightness":1,"speed":1}}],
      "bright":[{"id":"comp-rings","at":0,"level":100},{"id":"comp-rings","at":60000,"level":40}]}})";
    CHECK_EQ(decode(json, true, sink, message), 1);
    CHECK_STR(message, "");
    CHECK_EQ(sink.endValue, LW_TIMELINE_END_SHUFFLE);
    CHECK_EQ(sink.log.size(), 5);
    if (sink.log.size() == 5) {
      CHECK_STR(sink.log[0], "fade comp-rings 20000 blend");
      CHECK_STR(sink.log[1], "fade ocean 0 cut");
      CHECK_STR(sink.log[2], "cue comp-rings 90000 2 4000 ocean");
      CHECK_STR(sink.log[3], "point comp-rings 0 100");
      CHECK_STR(sink.log[4], "point comp-rings 60000 40");
    }
  }
  current = "decode: absent is nothing, and an empty object is repeat";
  {
    Sink sink;
    std::string message;
    CHECK_EQ(decode("{}", true, sink, message), 1);
    CHECK_EQ(sink.endValue, 99);
    CHECK_EQ(decode(R"({"timeline":{"v":1}})", true, sink, message), 1);
    CHECK_EQ(sink.endValue, LW_TIMELINE_END_REPEAT);
  }

  refusal("not an object", R"({"timeline":[1]})", "The timeline must be an object.");
  refusal("version", R"({"timeline":{"v":2}})", "This card plays timeline version 1 only.");
  refusal("unknown end", R"({"timeline":{"end":"bounce"}})",
          "The timeline end \"bounce\" is not one the card knows. Use repeat, shuffle or hold.");
  refusal("unknown kind", R"({"timeline":{"fades":[{"id":"ocean","ms":10,"kind":"wipe"}]}})",
          "The fade \"wipe\" is not one the card knows. Use blend, dark or cut.");
  refusal("fade too long", R"({"timeline":{"fades":[{"id":"ocean","ms":60001,"kind":"blend"}]}})",
          "The fade of \"ocean\" must be a whole number of milliseconds from 0 to 60000.");
  refusal("fade names no Moment", R"({"timeline":{"fades":[{"id":"gone","ms":10,"kind":"blend"}]}})",
          "The timeline names \"gone\", which is not a Moment in the playlist.");
  refusal("cue names no Moment", R"({"timeline":{"cues":[{"id":"gone","at":0,"zone":"z1","fadeMs":0,"look":{"patternId":"a"}}]}})",
          "The timeline names \"gone\", which is not a Moment in the playlist.");
  refusal("point names no Moment", R"({"timeline":{"bright":[{"id":"gone","at":0,"level":50}]}})",
          "The timeline names \"gone\", which is not a Moment in the playlist.");
  refusal("zone not in the Moment's zone set",
          R"({"timeline":{"cues":[{"id":"comp-rings","at":1000,"zone":"z9","fadeMs":0,"look":{"patternId":"a"}}]}})",
          "A layer change in \"comp-rings\" names the section \"z9\", which that Moment does not have.");
  refusal("cue past the Moment's length",
          R"({"timeline":{"cues":[{"id":"ocean","at":30001,"zone":"all","fadeMs":0,"look":{"patternId":"a"}}]}})",
          "A layer change in \"ocean\" comes after that Moment ends.");
  refusal("point past the Moment's length", R"({"timeline":{"bright":[{"id":"ocean","at":30001,"level":50}]}})",
          "A brightness point in \"ocean\" comes after that Moment ends.");
  refusal("level too low", R"({"timeline":{"bright":[{"id":"ocean","at":0,"level":4}]}})",
          "A brightness point in \"ocean\" must be a level from 5 to 100.");
  refusal("level too high", R"({"timeline":{"bright":[{"id":"ocean","at":0,"level":101}]}})",
          "A brightness point in \"ocean\" must be a level from 5 to 100.");
  refusal("cue fade too long",
          R"({"timeline":{"cues":[{"id":"ocean","at":0,"zone":"all","fadeMs":70000,"look":{"patternId":"a"}}]}})",
          "A layer change in \"ocean\" must fade over a whole number of milliseconds from 0 to 60000.");
  refusal("cue with no pattern", R"({"timeline":{"cues":[{"id":"ocean","at":0,"zone":"all","fadeMs":0,"look":{}}]}})",
          "A layer change in \"ocean\" must carry a look with a pattern.");
  refusal("cue look with an id", R"({"timeline":{"cues":[{"id":"ocean","at":0,"zone":"all","fadeMs":0,"look":{"id":"x","patternId":"a"}}]}})",
          "A layer change in \"ocean\" must carry a look with a pattern.");
  refusal("cues not a list", R"({"timeline":{"cues":{}}})", "The timeline cues must be a list.");

  // Counts over the limits name the whole number the project uses.
  {
    std::string cues = R"({"timeline":{"cues":[)";
    for (int i = 0; i < 97; i++) {
      if (i) cues += ",";
      cues += R"({"id":"ocean","at":0,"zone":"all","fadeMs":0,"look":{"patternId":"a"}})";
    }
    cues += "]}}";
    refusal("97 cues", cues.c_str(), "This project uses 97 layer changes. This card holds 96.");
    std::string points = R"({"timeline":{"bright":[)";
    for (int i = 0; i < 65; i++) {
      if (i) points += ",";
      points += R"({"id":"ocean","at":0,"level":50})";
    }
    points += "]}}";
    refusal("65 points", points.c_str(), "This project uses 65 brightness points. This card holds 64.");
  }

  current = "decode: the lenient walk keeps what fits";
  {
    Sink sink;
    std::string message;
    const char* json = R"({"timeline":{"end":"bounce","fades":[{"id":"gone","ms":1,"kind":"blend"},{"id":"ocean","ms":7,"kind":"dark"}],
      "bright":[{"id":"ocean","at":0,"level":3},{"id":"ocean","at":10,"level":30}]}})";
    CHECK_EQ(decode(json, false, sink, message), 1);
    CHECK_EQ(sink.endValue, LW_TIMELINE_END_REPEAT);
    CHECK_EQ(sink.log.size(), 2);
    if (sink.log.size() == 2) {
      CHECK_STR(sink.log[0], "fade ocean 7 dark");
      CHECK_STR(sink.log[1], "point ocean 10 30");
    }
  }
}

int main(int argc, char** argv) {
  if (argc < 2) {
    std::fprintf(stderr, "usage: timeline-golden <timeline.golden.json>\n");
    return 2;
  }
  std::ifstream file(argv[1]);
  std::stringstream text;
  text << file.rdbuf();
  JsonDocument golden;
  if (deserializeJson(golden, text.str())) {
    std::fprintf(stderr, "could not read %s\n", argv[1]);
    return 2;
  }
  JsonObjectConst constants = golden["shuffleConstants"].as<JsonObjectConst>();
  current = "shuffle constants";
  CHECK_EQ(constants["multiplier"].as<uint32_t>(), LW_TIMELINE_SHUFFLE_MULTIPLIER);
  CHECK_EQ(constants["increment"].as<uint32_t>(), LW_TIMELINE_SHUFFLE_INCREMENT);
  CHECK_EQ(constants["passMultiplier"].as<uint32_t>(), LW_TIMELINE_SHUFFLE_PASS_MULTIPLIER);
  CHECK_EQ(constants["shift"].as<uint32_t>(), LW_TIMELINE_SHUFFLE_SHIFT);

  easeCases(golden["ease"].as<JsonArrayConst>());
  brightnessCases(golden["brightness"].as<JsonArrayConst>());
  shuffleCases(golden["shuffle"].as<JsonArrayConst>());
  shuffleWalks(golden["shuffleWalks"].as<JsonArrayConst>());
  momentsFromPlaylist(golden["momentsFromPlaylist"].as<JsonArrayConst>());
  int covered = 0;
  stateCases(golden["states"].as<JsonArrayConst>(), covered);
  playerBehaviour();
  playbackHelpers();
  skipTwiceOnOneArrangement();
  decodeCases();

  const size_t total = golden["ease"].size() + golden["brightness"].size() + golden["shuffle"].size() +
                       golden["shuffleWalks"].size() + golden["momentsFromPlaylist"].size() + golden["states"].size();
  std::printf("timeline golden: %zu golden cases (%d of %zu states), %d checks, %d failed\n", total, covered,
              golden["states"].size(), checks, failures);
  return failures ? 1 : 0;
}
