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
//   skipTwiceOnOneArrangement      the layer mixes, frame by frame, through two skips,
//                                  also at the card's pace (a frame every 36 ms)
// For every state the card checks index, localMs, outgoingIndex,
// outgoingLocalMs, mode, showing, pictureAmount, darkScale, sameComp,
// brightnessLevel, pass, position and every layer's swatch, from and amount.
// "Same comp" is Studio's groupingId here; on the card it is "zone-look looks
// on the same zone set", which the main firmware computes into compKey.
#include <algorithm>
#include <cmath>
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

static const char* kindName(uint8_t kind) { return lwTimelineFadeKindName(kind); }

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
  std::vector<LwTimelineSpeedPoint> speed;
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
    lwTimelineWipeDirFrom(m["fadeDir"] | "forward", moment.fadeDir);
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
    moment.speedStart = static_cast<uint8_t>(t.speed.size());
    for (JsonObjectConst p : m["speed"].as<JsonArrayConst>()) {
      LwTimelineSpeedPoint point;
      point.atMs = p["atMs"].as<uint32_t>();
      point.rate = p["rate"].as<uint16_t>();
      t.speed.push_back(point);
    }
    moment.speedCount = static_cast<uint8_t>(t.speed.size() - moment.speedStart);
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
      lwTimelineFadeKindFrom(c["kind"] | "blend", cue.kind);
      cue.kind = lwTimelineMixKind(cue.kind);
      lwTimelineWipeDirFrom(c["dir"] | "forward", cue.dir);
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
  // Wipe, Dissolve and the speed line (present in golden files from round 2).
  if (!want["kind"].isNull()) CHECK_STR(lwTimelineFadeKindName(s.fadeKind), want["kind"].as<const char*>());
  if (!want["dir"].isNull()) CHECK_STR(lwTimelineWipeDirName(s.fadeDir), want["dir"].as<const char*>());
  const LwTimelineSpeedPoint* speed = t.speed.empty() ? nullptr : t.speed.data();
  const LwTimelineMoment& m = t.moments[s.index];
  if (!want["rate"].isNull()) {
    CHECK_EQ(lwTimelineRateAt(lwTimelineMomentSpeed(m, speed), m.speedCount, s.localMs), want["rate"].as<int>());
  }
  if (!want["clockMs"].isNull()) {
    CHECK_EQ(lwTimelineWarpedMs(lwTimelineMomentSpeed(m, speed), m.speedCount, s.localMs), want["clockMs"].as<uint32_t>());
  }
  if (!want["outgoingClockMs"].isNull()) {
    uint32_t outClock = 0;
    if (player.outgoing.present && !player.outgoing.foreign) {
      const LwTimelineMoment& o = t.moments[player.outgoing.index];
      const LwTimelineSpeedPoint* op = lwTimelineMomentSpeed(o, speed);
      outClock = lwTimelineWarpedMs(op, o.speedCount, player.outgoing.localMs);
      // The first half of a dark fade: the outgoing look plays on at its final rate.
      if (s.mode == LW_TIMELINE_DARK && s.showingOut) {
        outClock += static_cast<uint32_t>((static_cast<uint64_t>(s.localMs) *
                                           lwTimelineRateAt(op, o.speedCount, player.outgoing.localMs)) / 100u);
      }
    }
    CHECK_EQ(outClock, want["outgoingClockMs"].as<uint32_t>());
  }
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
        hasStartFrom, startFrom, sameLook, s.fadeKind, s.fadeDir);
    current += " / layer " + layer.id;
    JsonObjectConst w = wantLayers[layer.id].as<JsonObjectConst>();
    std::string target;
    swatchOf(t, layerState.target, zone, target);
    CHECK_STR(target, w["swatchId"].is<const char*>() ? w["swatchId"].as<const char*>() : "");
    std::string from;
    if (layerState.mixing) swatchOf(t, layerState.from, zone, from);
    CHECK_STR(from, w["fromSwatchId"].is<const char*>() ? w["fromSwatchId"].as<const char*>() : "");
    CHECK_EQ(layerState.amount, w["amount"].as<int>());
    if (!w["kind"].isNull()) CHECK_STR(lwTimelineFadeKindName(layerState.kind), w["kind"].as<const char*>());
    if (!w["dir"].isNull()) CHECK_STR(lwTimelineWipeDirName(layerState.dir), w["dir"].as<const char*>());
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

// ---- the card's own pace: a frame every 36 ms, changes at any millisecond --------
//
// main.cpp's Timeline service and frame, step for step, on a two-zone canvas
// of 16 lights (8 a zone) with the logical and physical frames the same. The
// real player and the real header mixes; what main.cpp adds (which mix a
// change starts, the held picture, the dark fade's scale and the look
// brightness carried across a change) is copied here function by function.
// A frame goes out only every 36 ms, as measured on the card, and a Moment
// change draws its look on the canvas at once (startLook renders, which also
// puts the next frame 36 ms out). So changes can land with no frame between
// them, which a frame every millisecond never shows.

namespace cardpace {

constexpr uint8_t kZones = 2;
constexpr uint8_t kPerZone = 8;
constexpr uint8_t kLights = kZones * kPerZone;
constexpr uint32_t kFrameMs = 36;
constexpr uint8_t kColour[4][3] = {{0, 0, 0}, {255, 255, 255}, {0, 0, 255}, {255, 0, 0}};

struct Ranges {
  void operator()(uint8_t zone, const std::function<void(uint32_t, uint32_t)>& fn) const {
    if (zone < kZones) fn(static_cast<uint32_t>(zone) * kPerZone, kPerZone);
  }
};

struct Card {
  bool settle = true;  // false: the canvas as it was before the fix
  LwTimelinePlayer player;
  LwTimelineMoment moments[3];
  uint8_t momentLook[3][kZones] = {};
  LwTimelineCue cues[3];
  uint8_t cueLook[3] = {};
  uint32_t applied = 0;
  uint8_t cuesApplied = 0;
  LwTimelineLayerMixes mixes;
  uint8_t zoneLook[kZones] = {};
  uint8_t appearance[kZones] = {};
  uint8_t live[3 * kLights] = {};
  uint8_t kept[3 * kLights] = {};
  uint8_t physical[3 * kLights] = {};
  uint8_t held[3 * kLights] = {};
  bool heldActive = false;
  uint32_t heldStartedAtMs = 0;
  uint32_t heldMs = 0;
  uint8_t heldKind = LW_FADE_BLEND;
  uint8_t heldDir = LW_WIPE_FORWARD;
  bool darkSwapPending = false;
  bool fadeOwnsScale = false;
  float fadeScale = 1.0f;
  float lookFrom = 1.0f;
  uint8_t lookMix = 255;
  uint32_t nextFrameAt = 0;
  float output[3 * kLights] = {};

  // renderCurrentLook: every zone in its look; the canvas is now unmixed.
  void render() {
    for (uint8_t z = 0; z < kZones; z++)
      for (uint8_t p = 0; p < kPerZone; p++) std::memcpy(live + 3 * (z * kPerZone + p), kColour[zoneLook[z]], 3);
    mixes.canvasDrawn = true;
  }
  // startLook: the Moment's zone looks, drawn at once (renderCurrentLook(true)).
  void select(uint8_t index, uint32_t now) {
    std::memcpy(zoneLook, momentLook[index], kZones);
    render();
    nextFrameAt = now + kFrameMs;
  }
  void settleCanvas() {
    if (settle) lwTimelineSettleLayers(mixes, kZones, live, kept, Ranges());
  }
  float mixedLookBrightness() const {
    return lookMix >= 255 ? 1.0f : lookFrom + (1.0f - lookFrom) * (static_cast<float>(lookMix) / 255.0f);
  }
  void startHeld(uint32_t startedAt, uint32_t fadeMs, uint8_t kind, uint8_t dir) {
    if (fadeMs == 0) {
      heldActive = false;
      return;
    }
    std::memcpy(held, physical, sizeof(held));
    heldStartedAtMs = startedAt;
    heldMs = fadeMs;
    heldKind = lwTimelineMixKind(kind);
    heldDir = heldKind == LW_FADE_WIPE ? dir : static_cast<uint8_t>(LW_WIPE_FORWARD);
    heldActive = true;
  }
  // timelineSwapToMoment
  void swapTo(const LwTimelineState& state, uint32_t now, bool showingOlder = false) {
    const float shownScale = (fadeOwnsScale && state.mode != LW_TIMELINE_DARK) ? fadeScale : 1.0f;
    lookFrom = mixedLookBrightness() * shownScale;
    const bool layers = state.mode == LW_TIMELINE_LAYERS && !showingOlder;
    const bool isHeld = state.mode == LW_TIMELINE_HELD || (state.mode == LW_TIMELINE_LAYERS && !layers);
    if (isHeld) {
      mixes.mask = 0;
      startHeld(player.fadeStartedAtMs, state.fadeMs, state.fadeKind, state.fadeDir);
    }
    if (!layers) {
      select(state.index, now);
      return;
    }
    settleCanvas();
    lwTimelineSwapLayers(
        mixes, kZones, now, player.fadeStartedAtMs, state.fadeMs, live, kept, Ranges(),
        [&](uint8_t z) { appearance[z] = zoneLook[z]; }, [&]() { select(state.index, now); },
        [&](uint8_t z) { return zoneLook[z] != appearance[z]; }, state.fadeKind, state.fadeDir);
  }
  // timelineEnterMoment
  void enter(uint32_t now) {
    const LwTimelineState state = lwTimelinePlayerState(player, moments, nullptr, now);
    cuesApplied = 0;
    const bool showingOlder = darkSwapPending;
    darkSwapPending = false;
    if (state.mode == LW_TIMELINE_DARK) {
      fadeOwnsScale = true;
      if (state.showingOut) {
        darkSwapPending = true;
        return;
      }
      heldActive = false;
      mixes.mask = 0;
    } else if (state.mode != LW_TIMELINE_LAYERS) {
      mixes.mask = 0;
    }
    swapTo(state, now, showingOlder);
  }
  // timelineApplyDueCues (timelineStartZoneMix keeps after settling)
  void applyDueCues(const LwTimelineState& state, uint32_t now) {
    const LwTimelineMoment& moment = moments[state.index];
    if (moment.cueCount == 0) return;
    const uint8_t due = lwTimelineCuesDue(&cues[moment.cueStart], moment.cueCount, cuesApplied, state.localMs);
    for (uint8_t k = cuesApplied; k < due; k++) {
      const uint8_t slot = static_cast<uint8_t>(moment.cueStart + k);
      const LwTimelineCue& cue = cues[slot];
      uint32_t startedAt = now - (state.localMs - cue.atMs);
      uint32_t fadeMs = cue.fadeMs;
      uint8_t kind = cue.kind;
      uint8_t dir = cue.dir;
      if (cue.atMs == 0) {
        startedAt = player.fadeStartedAtMs;
        fadeMs = state.mode == LW_TIMELINE_LAYERS ? state.fadeMs : 0;
        kind = state.fadeKind;
        dir = state.fadeDir;
      }
      if (!heldActive) {
        if (cue.atMs != 0 && fadeMs > 0) {
          settleCanvas();
          lwTimelineKeepLayer(cue.zone, live, kept, Ranges());
        }
        lwTimelineLayerMixBegin(mixes, cue.zone, startedAt, fadeMs, kind, dir);
      }
      zoneLook[cue.zone] = cueLook[slot];
    }
    cuesApplied = due;
  }
  // runtimeServicePlaylist
  void service(uint32_t now) {
    lwTimelineTick(player, moments, now);
    if (player.generation != applied) {
      applied = player.generation;
      enter(now);
    }
    const LwTimelineState state = lwTimelinePlayerState(player, moments, nullptr, now);
    if (darkSwapPending && !(state.mode == LW_TIMELINE_DARK && state.showingOut)) {
      darkSwapPending = false;
      heldActive = false;
      mixes.mask = 0;
      swapTo(state, now);
    }
    if (state.mode == LW_TIMELINE_DARK) {
      fadeScale = static_cast<float>(state.darkScale) / 255.0f;
      fadeOwnsScale = true;
    } else if (fadeOwnsScale) {
      fadeScale = 1.0f;
      fadeOwnsScale = false;
    }
    lookMix = (state.mode == LW_TIMELINE_HELD || state.mode == LW_TIMELINE_LAYERS)
        ? lwTimelineEase8(lwTimelineFadeElapsed(player, now), state.fadeMs) : 255;
    if (!darkSwapPending) applyDueCues(state, now);
  }
  // The loop's render pass: draw, layer mixes, held picture, brightness.
  bool frame(uint32_t now) {
    if (now < nextFrameAt) return false;
    nextFrameAt = now + kFrameMs;
    render();
    if (mixes.mask == 0) lwTimelineLayersShown(mixes, now);
    else lwTimelineApplyLayerMixes(mixes, kZones, now, live, kept, Ranges());
    std::memcpy(physical, live, sizeof(physical));
    if (heldActive) {
      const uint8_t amount = lwTimelineEase8(now - heldStartedAtMs, heldMs);
      if (amount >= 255) heldActive = false;
      else if (heldKind == LW_FADE_BLEND) lwTimelineMixBytes(physical, held, sizeof(physical), amount);
      else lwTimelineSweepMixRun(physical, held, kLights, heldKind, heldDir, amount, 0, kLights);
    }
    const float brightness = mixedLookBrightness() * fadeScale;
    for (size_t i = 0; i < sizeof(physical); i++) output[i] = physical[i] * brightness;
    return true;
  }
};

struct Plan {
  const char* name;
  int16_t comp[3];
  uint32_t length[3];
  uint8_t kind[3];  // the fade each Moment comes in with on its own (the timer's)
  uint32_t fadeMs[3];
  uint32_t skipAt[2];  // 0: no skip
  bool cueAtZero;      // Moment 1 changes zone 1 at 0 (applied in the pass it begins)
  uint32_t cueAtMs;    // Moment 1 changes zone 0 at this time (0: none)
  bool firstSkipBeforePass = false;  // the first skip reaches the card before its millisecond's pass
};

// Runs one plan; returns the largest step any light took from one frame that
// went out to the next. Changes land after the loop pass of their
// millisecond, each in a pass of its own (the web server answers between
// passes), so two changes in one millisecond have no frame between them.
static float run(const Plan& plan, bool settle, uint32_t& worstAt, bool& finished) {
  Card card;
  card.settle = settle;
  static const uint8_t looks[3][kZones] = {{0, 2}, {1, 3}, {2, 3}};  // zone 1 keeps its look into Moment 2
  uint8_t cueCount = 0;
  for (uint8_t m = 0; m < 3; m++) {
    LwTimelineMoment& moment = card.moments[m];
    moment.lengthMs = plan.length[m];
    moment.fadeMs = lwTimelinePlayedFadeMs(plan.fadeMs[m], plan.kind[m], plan.length[m]);
    moment.fadeKind = plan.kind[m];
    moment.fadeDir = LW_WIPE_BACK;
    moment.compKey = plan.comp[m];
    moment.cueStart = cueCount;
    std::memcpy(card.momentLook[m], looks[m], kZones);
    if (m == 1 && plan.cueAtZero) {
      card.cues[cueCount].atMs = 0;
      card.cues[cueCount].zone = 1;
      card.cueLook[cueCount] = 1;
      cueCount++;
      moment.cueCount++;
    }
    if (m == 1 && plan.cueAtMs) {
      card.cues[cueCount].atMs = plan.cueAtMs;
      card.cues[cueCount].fadeMs = 4000;
      card.cues[cueCount].kind = plan.kind[1];
      card.cues[cueCount].dir = LW_WIPE_BACK;
      card.cues[cueCount].zone = 0;
      card.cueLook[cueCount] = 3;
      cueCount++;
      moment.cueCount++;
    }
  }
  lwTimelineReset(card.player, 3, LW_TIMELINE_END_HOLD);
  lwTimelineStart(card.player, 0, 0);
  card.applied = card.player.generation;
  card.select(0, 0);
  card.nextFrameAt = 0;
  card.frame(0);
  float shown[3 * kLights];
  std::memcpy(shown, card.output, sizeof(shown));
  float worst = 0;
  worstAt = 0;
  for (uint32_t now = 1; now <= 9000; now++) {
    if (plan.firstSkipBeforePass && plan.skipAt[0] == now) lwTimelineNext(card.player, card.moments, now, false, 100);
    card.service(now);
    for (uint8_t s = 0; s < 2; s++) {
      const uint32_t at = plan.skipAt[s];
      if (at == 0 || at != now || (s == 0 && plan.firstSkipBeforePass)) continue;
      lwTimelineNext(card.player, card.moments, now, false, 100);
      card.service(now);
    }
    if (!card.frame(now)) continue;
    for (size_t i = 0; i < sizeof(shown) / sizeof(shown[0]); i++) {
      const float step = std::abs(card.output[i] - shown[i]);
      if (step > worst) {
        worst = step;
        worstAt = now;
      }
    }
    std::memcpy(shown, card.output, sizeof(shown));
  }
  // Everything finished: no mix left, the lights show the last Moment's looks.
  finished = card.mixes.mask == 0 && !card.heldActive && card.fadeScale == 1.0f &&
             std::memcmp(card.physical, card.live, sizeof(card.live)) == 0 &&
             card.output[0] == kColour[card.zoneLook[0]][0];
  return worst;
}

}  // namespace cardpace

static void skipsAtTheCardsPace() {
  using cardpace::Plan;
  // The largest step a fade makes on its own between two frames 36 ms apart:
  // a 1000 ms blend moves e by at most 1.5 * 255 * 36 / 1000 < 14, so a light
  // going all the way from 0 to 255 moves under 16 levels a frame. A wipe or
  // dissolve over 4000 ms moves its front up to 7 a frame, and a light under
  // the soft edge 255 / 64 for each: under 30. Two fades on one light (a held
  // picture over a layer mix, or a dark fade's scale) add up: under 48.
  // The fault this guards against moved a light 76 levels on the real card
  // and up to the whole 255 here.
  int failedBefore = 0;
  float worstBefore = 0;
  std::string worstBeforeName;
  for (const uint8_t kind : {static_cast<uint8_t>(LW_FADE_BLEND), static_cast<uint8_t>(LW_FADE_WIPE),
                             static_cast<uint8_t>(LW_FADE_DISSOLVE)}) {
    const bool sweep = kind != LW_FADE_BLEND;
    for (const uint32_t gap : {0u, 1u, 10u, 20u, 35u}) {
      const uint32_t B = LW_FADE_BLEND;
      const Plan plans[] = {
          // Two skips on one arrangement (the fault as measured).
          {"two skips", {0, 0, 0}, {10000, 10000, 10000}, {B, kind, kind}, {4000, 4000, 4000},
           {500, 500 + gap}, false, 0},
          // The timer's own change (in `kind`), then a skip.
          {"a timed change then a skip", {0, 0, 0}, {500, 10000, 10000}, {B, kind, kind}, {4000, 4000, 4000},
           {500 + gap, 0}, false, 0},
          // A skip that reaches the card in the millisecond the timer ends
          // Moment 0, before that pass, then a second skip. (A skip followed
          // by a timed change within a frame needs a Moment shorter than a
          // frame, whose own fade is then shorter than a frame: a cut.)
          {"a skip as the timer ends a Moment, then a skip", {0, 0, 0}, {500, 10000, 10000}, {B, kind, kind},
           {4000, 4000, 4000}, {500, 500 + gap}, false, 0, true},
          // A skip whose Moment changes a layer at 0 in the same pass, then a skip.
          {"a skip with a layer change at 0, then a skip", {0, 0, 0}, {10000, 10000, 10000}, {B, kind, kind},
           {4000, 4000, 4000}, {500, 500 + gap}, true, 0},
          // A skip, then a layer change (in `kind`) due before the next frame.
          {"a skip then a layer change", {0, 0, 0}, {10000, 10000, 10000}, {B, kind, kind}, {4000, 4000, 4000},
           {500, 0}, false, gap ? gap : 1u},
          // A layer change, then a skip in the next pass of the same millisecond.
          {"a layer change then a skip", {0, 0, 0}, {10000, 10000, 10000}, {B, kind, kind}, {4000, 4000, 4000},
           {500, 500 + 100 + gap}, false, 100},
          // Held picture: into another arrangement in `kind`, then a skip on it.
          {"held picture, then a skip on its arrangement", {0, 1, 1}, {500, 10000, 10000}, {B, kind, kind},
           {4000, 4000, 4000}, {500 + gap, 0}, false, 0},
          {"held picture, then a skip to a third arrangement", {0, 1, 2}, {500, 10000, 10000}, {B, kind, kind},
           {4000, 4000, 4000}, {500 + gap, 0}, false, 0},
          // Dark fade: a skip in its first half, and one just after the swap at the bottom.
          {"dark fade, a skip in its first half", {0, 0, 0}, {500, 10000, 10000}, {B, LW_FADE_DARK, kind},
           {4000, 2000, 4000}, {500 + gap, 0}, false, 0},
          {"dark fade, a skip just after the bottom", {0, 0, 0}, {500, 10000, 10000}, {B, LW_FADE_DARK, kind},
           {4000, 2000, 4000}, {1500 + gap, 0}, false, 0},
      };
      for (const Plan& plan : plans) {
        current = std::string(kindName(kind)) + ", " + plan.name + ", " + std::to_string(gap) +
                  " ms apart, a frame every 36 ms";
        const bool layered = plan.comp[1] == plan.comp[0] && plan.comp[2] == plan.comp[1] &&
                             plan.kind[1] != LW_FADE_DARK;
        const float allowed = layered && !sweep ? 16.0f : layered ? 30.0f : 48.0f;
        uint32_t worstAt = 0;
        bool finished = false;
        const float worst = cardpace::run(plan, true, worstAt, finished);
        if (worst > allowed)
          std::fprintf(stderr, "  [%s] worst step %.1f at %u ms (allowed %.0f)\n", current.c_str(), worst, worstAt,
                       allowed);
        CHECK_EQ(worst <= allowed, 1);
        CHECK_EQ(finished, 1);
        // The same plan on the canvas as it was before the fix, for the record.
        uint32_t beforeAt = 0;
        bool unusedFinished = false;
        const float before = cardpace::run(plan, false, beforeAt, unusedFinished);
        if (before > allowed) failedBefore++;
        if (before > worstBefore) {
          worstBefore = before;
          worstBeforeName = current + " at " + std::to_string(beforeAt) + " ms";
        }
      }
    }
  }
  std::printf("timeline golden: at the card's pace, without settling the canvas %d plans would jump "
              "(worst %.0f levels: %s)\n",
              failedBefore, worstBefore, worstBeforeName.c_str());
  current = "at the card's pace, the canvas as it was before the fix jumps";
  CHECK_EQ(failedBefore > 0, 1);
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
  uint8_t live[12] = {};
  uint8_t kept[12] = {};
  uint8_t shown[12] = {};
  uint8_t showing = 0;  // the Moment whose look is selected
  uint8_t appearance[2] = {};
  auto render = [&]() {
    for (uint8_t z = 0; z < 2; z++)
      for (uint8_t p = 0; p < 2; p++) std::memcpy(live + 3 * (2 * z + p), colour[showing][z], 3);
  };

  // Blend as before. Wipe and Dissolve: Moment 0 lasts 100 ms, so the first
  // change is the timer's and spreads light by light; the skip that follows
  // (a goto, always a blend) starts from what that spread had reached.
  for (const uint8_t kind : {static_cast<uint8_t>(LW_FADE_BLEND), static_cast<uint8_t>(LW_FADE_WIPE),
                             static_cast<uint8_t>(LW_FADE_DISSOLVE)}) {
  LwTimelineMoment moments[3];
  for (LwTimelineMoment& m : moments) {
    m.lengthMs = 10000;
    m.fadeMs = 2000;
    m.compKey = 0;
    m.fadeKind = kind;
    m.fadeDir = LW_WIPE_BACK;
  }
  if (kind != LW_FADE_BLEND) moments[0].lengthMs = 100;
  // A blend moves e at most 2 a frame (e steps with p, which steps 255 times
  // a fade). A light under a wipe's soft edge moves 255/64 for each step of
  // the front, and the front moves up to 3 when e moves 2: at most 12 levels
  // a frame. (The jump this guards against measured 36 on the real card.)
  const int allowed = kind == LW_FADE_BLEND ? 2 : 12;
  for (const uint32_t secondSkipAt : {150u, 400u, 700u, 990u}) {
    current = std::string(kindName(kind)) + ": two changes " + std::to_string(secondSkipAt - 100) +
              " ms apart on one arrangement never jump";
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
      if ((now == 100 && kind == LW_FADE_BLEND) || now == secondSkipAt) lwTimelineNext(player, moments, now);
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
            },
            state.fadeKind, state.fadeDir);
        if (now == 100 && kind != LW_FADE_BLEND) CHECK_EQ(lwTimelineSweepMask(mixes) != 0, 1);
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
    if (worst > allowed) std::fprintf(stderr, "  [%s] worst step %d at %u ms\n", current.c_str(), worst, worstAt);
    CHECK_EQ(worst <= allowed, 1);
    // Every mix finished on Moment 2's colours.
    CHECK_EQ(mixes.mask, 0);
    CHECK_EQ(lwTimelineCurrent(player), 2);
    CHECK_EQ(std::memcmp(live, colour[2][0], 3), 0);
    CHECK_EQ(std::memcmp(live + 6, colour[2][1], 3), 0);
  }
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

  skipsAtTheCardsPace();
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
  bool fade(const char* id, uint32_t ms, uint8_t kind, uint8_t dir) {
    log.push_back(std::string("fade ") + id + " " + std::to_string(ms) + " " + kindName(kind) +
                  (dir != LW_WIPE_FORWARD ? std::string(" ") + lwTimelineWipeDirName(dir) : std::string()));
    return true;
  }
  bool cue(const char* id, uint32_t at, uint8_t zone, uint32_t fadeMs, uint8_t kind, uint8_t dir, JsonObjectConst look) {
    log.push_back(std::string("cue ") + id + " " + std::to_string(at) + " " + std::to_string(zone) + " " +
                  std::to_string(fadeMs) + " " + (look["patternId"] | "") +
                  (kind != LW_FADE_BLEND ? std::string(" ") + kindName(kind) : std::string()) +
                  (dir != LW_WIPE_FORWARD ? std::string(" ") + lwTimelineWipeDirName(dir) : std::string()));
    return true;
  }
  bool point(const char* id, uint32_t at, uint8_t level) {
    log.push_back(std::string("point ") + id + " " + std::to_string(at) + " " + std::to_string(level));
    return true;
  }
  bool speed(const char* id, uint32_t at, uint16_t rate) {
    log.push_back(std::string("speed ") + id + " " + std::to_string(at) + " " + std::to_string(rate));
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
  refusal("a kind that is not a word", R"({"timeline":{"fades":[{"id":"ocean","ms":10,"kind":3}]}})",
          "The fade of \"ocean\" must name its kind as a word: blend, wipe, dissolve, dark or cut.");
  refusal("a cue kind that is not a word",
          R"({"timeline":{"cues":[{"id":"ocean","at":0,"zone":"all","fadeMs":0,"kind":true,"look":{"patternId":"a"}}]}})",
          "A layer change in \"ocean\" must name its kind as a word: blend, wipe or dissolve.");
  refusal("speed point names no Moment", R"({"timeline":{"speed":[{"id":"gone","at":0,"rate":100}]}})",
          "The timeline names \"gone\", which is not a Moment in the playlist.");
  refusal("speed point with no Moment", R"({"timeline":{"speed":[{"at":0,"rate":100}]}})",
          "Each speed point must name its Moment.");
  refusal("speed point past the Moment's length", R"({"timeline":{"speed":[{"id":"ocean","at":30001,"rate":100}]}})",
          "A speed point in \"ocean\" comes after that Moment ends.");
  refusal("speed point at a fraction", R"({"timeline":{"speed":[{"id":"ocean","at":1.5,"rate":100}]}})",
          "A speed point in \"ocean\" must say when it is, in whole milliseconds.");
  refusal("rate too low", R"({"timeline":{"speed":[{"id":"ocean","at":0,"rate":24}]}})",
          "A speed point in \"ocean\" must be a whole percent from 25 to 400.");
  refusal("rate too high", R"({"timeline":{"speed":[{"id":"ocean","at":0,"rate":401}]}})",
          "A speed point in \"ocean\" must be a whole percent from 25 to 400.");
  refusal("rate a fraction", R"({"timeline":{"speed":[{"id":"ocean","at":0,"rate":99.5}]}})",
          "A speed point in \"ocean\" must be a whole percent from 25 to 400.");
  refusal("speed not a list", R"({"timeline":{"speed":{}}})", "The timeline speed must be a list.");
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
    std::string speeds = R"({"timeline":{"speed":[)";
    for (int i = 0; i < 65; i++) {
      if (i) speeds += ",";
      speeds += R"({"id":"ocean","at":0,"rate":100})";
    }
    speeds += "]}}";
    refusal("65 speed points", speeds.c_str(), "This project uses 65 speed points. This card holds 64.");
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

// ---- round 2: Wipe, Dissolve and the speed line, straight from the spec -------
//
// The references below are a direct transcription of the spec's formulas
// (transitions spec sections A and B), written without the header's helpers,
// so the card's stepped runs and closed forms are checked against the rule
// itself and not against themselves.

namespace spec {

const char* const kinds[] = {"blend", "wipe", "dissolve"};
const char* const dirs[] = {"forward", "back", "out", "in"};

// Section A: w for light i of n, e into the transition.
long long amount(const std::string& kind, const std::string& dir, long long e, long long i, long long n) {
  if (kind != "wipe" && kind != "dissolve") return e;
  const long long S = 64;
  const long long front = (e * (255 + S)) / 255;
  long long k;
  if (kind == "dissolve") {
    const uint32_t product = static_cast<uint32_t>(static_cast<uint64_t>(i + 1) * 2654435761ull);  // mod 2^32
    k = product >> 24;
  } else {
    const long long u = n > 1 ? (i * 255) / (n - 1) : 0;
    if (dir == "back") k = 255 - u;
    else if (dir == "out") k = std::llabs(2 * u - 255);
    else if (dir == "in") k = 255 - std::llabs(2 * u - 255);
    else k = u;
  }
  long long c = front - k;
  if (c < 0) c = 0;
  if (c > S) c = S;
  return (c * 255) / S;
}

// channel = a + trunc((b - a) * w / 255)
long long channel(long long a, long long b, long long w) { return a + (b - a) * w / 255; }

struct Point { long long at; long long rate; };

// Section B: rate(t), the straight line between the points either side.
long long rate(const std::vector<Point>& p, long long t) {
  if (p.empty()) return 100;
  if (t <= p.front().at) return p.front().rate;
  if (t >= p.back().at) return p.back().rate;
  size_t index = 0;
  while (index + 1 < p.size() && p[index + 1].at <= t) index++;
  const Point& a = p[index];
  const Point& b = p[index + 1];
  if (a.at == b.at) return b.rate;
  return a.rate + (b.rate - a.rate) * (t - a.at) / (b.at - a.at);
}

// Section B: warped(t), the sum of the stretches up to t. Flat before the
// first point and after the last, floor(d * r / 100); a completed piece
// floor(L * (r0 + r1) / 200); the partial piece, x = t - t0, L = t1 - t0,
// floor(x * (2 * r0 * L + (r1 - r0) * x) / (200 * L)). Signed 64-bit; every
// numerator is non-negative, so division is the floor.
long long warped(const std::vector<Point>& p, long long t) {
  if (p.empty()) return t;
  if (t <= p.front().at) return t * p.front().rate / 100;
  long long total = p.front().at * p.front().rate / 100;
  for (size_t j = 0; j + 1 < p.size(); j++) {
    const long long t0 = p[j].at, r0 = p[j].rate, t1 = p[j + 1].at, r1 = p[j + 1].rate;
    if (t1 <= t0) continue;
    const long long L = t1 - t0;
    if (t >= t1) { total += L * (r0 + r1) / 200; continue; }
    const long long x = t - t0;
    return total + x * (2 * r0 * L + (r1 - r0) * x) / (200 * L);
  }
  return total + (t - p.back().at) * p.back().rate / 100;
}

}  // namespace spec

static uint8_t kindCode(const std::string& name) {
  uint8_t kind = LW_FADE_BLEND;
  lwTimelineFadeKindFrom(name.c_str(), kind);
  return kind;
}

static uint8_t dirCode(const std::string& name) {
  uint8_t dir = LW_WIPE_FORWARD;
  lwTimelineWipeDirFrom(name.c_str(), dir);
  return dir;
}

// The golden file's lightAmounts and speed sections (when present).
static void goldenRoundTwo(JsonObjectConst golden) {
  for (JsonObjectConst c : golden["lightAmounts"].as<JsonArrayConst>()) {
    const std::string kind = c["kind"] | "blend";
    const std::string dir = c["dir"] | "forward";
    const uint32_t n = c["n"].as<uint32_t>();
    const uint32_t i = c["i"].as<uint32_t>();
    const uint8_t e = c["e"].as<uint8_t>();
    current = "golden light amount " + kind + " " + dir + " e " + std::to_string(e) + " i " + std::to_string(i) +
              " n " + std::to_string(n);
    CHECK_EQ(lwTimelineLightAmount(kindCode(kind), dirCode(dir), e, i, n), c["expected"].as<int>());
  }
  for (JsonObjectConst c : golden["speed"].as<JsonArrayConst>()) {
    current = std::string("golden speed: ") + (c["name"] | "");
    std::vector<LwTimelineSpeedPoint> points;
    for (JsonObjectConst p : c["points"].as<JsonArrayConst>()) {
      LwTimelineSpeedPoint point;
      point.atMs = p["atMs"].as<uint32_t>();
      point.rate = p["rate"].as<uint16_t>();
      points.push_back(point);
    }
    const LwTimelineSpeedPoint* data = points.empty() ? nullptr : points.data();
    const uint8_t count = static_cast<uint8_t>(points.size());
    CHECK_EQ(lwTimelineRateAt(data, count, c["tMs"].as<uint32_t>()), c["rate"].as<int>());
    CHECK_EQ(lwTimelineWarpedMs(data, count, c["tMs"].as<uint32_t>()), c["clockMs"].as<uint32_t>());
  }
}

// Every kind and direction, light by light, against section A; the stepped
// runs (ascending, descending, split at odd places) against the same.
static void lightAmountsFromSpec() {
  const uint32_t lineLengths[] = {1, 2, 5, 41, 300};
  const uint8_t eased[] = {0, 1, 64, 127, 128, 254, 255};
  for (const char* kindName : spec::kinds) {
    for (const char* dirName : spec::dirs) {
      const std::string kind = kindName;
      const std::string dir = dirName;
      if (kind != "wipe" && dir != "forward") continue;
      const uint8_t kc = kindCode(kind);
      const uint8_t dc = dirCode(dir);
      for (const uint32_t n : lineLengths) {
        for (const uint8_t e : eased) {
          current = "light amount " + kind + " " + dir + " n " + std::to_string(n) + " e " + std::to_string(e);
          std::vector<uint8_t> held(3 * n), up(3 * n), down(3 * n), split(3 * n), want(3 * n);
          for (uint32_t i = 0; i < n; i++) {
            const uint8_t a[3] = {static_cast<uint8_t>(i * 7), 255, 0};
            const uint8_t b[3] = {static_cast<uint8_t>(255 - i * 3), 0, 200};
            for (int ch = 0; ch < 3; ch++) {
              held[3 * i + ch] = a[ch];
              up[3 * i + ch] = split[3 * i + ch] = b[ch];
            }
            const long long w = spec::amount(kind, dir, e, i, n);
            CHECK_EQ(lwTimelineLightAmount(kc, dc, e, i, n), w);
            for (int ch = 0; ch < 3; ch++) want[3 * i + ch] = static_cast<uint8_t>(spec::channel(a[ch], b[ch], w));
            if (e == 0) CHECK_EQ(w, 0);
            if (e == 255) CHECK_EQ(w, 255);
          }
          // Descending: the same lights stored last-first, as on a reversed segment.
          std::vector<uint8_t> heldDown(3 * n);
          for (uint32_t i = 0; i < n; i++) {
            for (int ch = 0; ch < 3; ch++) {
              heldDown[3 * (n - 1 - i) + ch] = held[3 * i + ch];
              down[3 * (n - 1 - i) + ch] = up[3 * i + ch];
            }
          }
          if (kc == LW_FADE_BLEND) {
            lwTimelineMixBytes(up.data(), held.data(), 3 * n, e);
          } else {
            lwTimelineSweepMixRun(up.data(), held.data(), n, kc, dc, e, 0, n);
            lwTimelineSweepMixRun(down.data(), heldDown.data(), n, kc, dc, e, n - 1, n, true);
            const uint32_t cut = n / 3;
            lwTimelineSweepMixRun(split.data(), held.data(), cut, kc, dc, e, 0, n);
            lwTimelineSweepMixRun(split.data() + 3 * cut, held.data() + 3 * cut, n - cut, kc, dc, e, cut, n);
            bool downOk = true;
            bool splitOk = true;
            for (uint32_t i = 0; i < n; i++) {
              for (int ch = 0; ch < 3; ch++) {
                if (down[3 * (n - 1 - i) + ch] != want[3 * i + ch]) downOk = false;
                if (split[3 * i + ch] != want[3 * i + ch]) splitOk = false;
              }
            }
            CHECK_EQ(downOk, 1);
            CHECK_EQ(splitOk, 1);
          }
          CHECK_EQ(up == want, 1);
        }
      }
    }
  }

  current = "a wipe sweeps one way along its direction, and no light ever steps back";
  for (const char* dirName : spec::dirs) {
    const uint8_t dc = dirCode(dirName);
    for (const uint32_t n : lineLengths) {
      // A light's place along the direction of travel: smaller goes first.
      std::vector<long long> place(n);
      for (uint32_t i = 0; i < n; i++) {
        const long long u = n > 1 ? (static_cast<long long>(i) * 255) / (n - 1) : 0;
        const long long fromMiddle = std::llabs(2 * u - 255);
        place[i] = dc == LW_WIPE_FORWARD ? u : dc == LW_WIPE_BACK ? -u : dc == LW_WIPE_OUT ? fromMiddle : -fromMiddle;
      }
      bool ordered = true;
      bool forwardInTime = true;
      std::vector<uint8_t> previous(n, 0);
      for (uint32_t e = 0; e <= 255; e++) {
        std::vector<uint8_t> w(n);
        for (uint32_t i = 0; i < n; i++) w[i] = lwTimelineLightAmount(LW_FADE_WIPE, dc, static_cast<uint8_t>(e), i, n);
        for (uint32_t i = 0; i < n; i++) {
          if (w[i] < previous[i]) forwardInTime = false;
          for (uint32_t j = 0; j < n; j++) {
            if (place[i] < place[j] && w[i] < w[j]) ordered = false;
          }
        }
        previous = w;
      }
      current = std::string("wipe ") + dirName + " is monotonic along its direction, n " + std::to_string(n);
      CHECK_EQ(ordered, 1);
      CHECK_EQ(forwardInTime, 1);
    }
  }
  current = "a dissolve never steps back in time either";
  {
    bool forwardInTime = true;
    for (uint32_t e = 1; e <= 255; e++)
      for (uint32_t i = 0; i < 300; i++)
        if (lwTimelineLightAmount(LW_FADE_DISSOLVE, 0, static_cast<uint8_t>(e), i, 300) <
            lwTimelineLightAmount(LW_FADE_DISSOLVE, 0, static_cast<uint8_t>(e - 1), i, 300)) forwardInTime = false;
    CHECK_EQ(forwardInTime, 1);
  }
}

static std::vector<LwTimelineSpeedPoint> speedPoints(const std::vector<spec::Point>& points) {
  std::vector<LwTimelineSpeedPoint> out;
  for (const spec::Point& p : points) {
    LwTimelineSpeedPoint point;
    point.atMs = static_cast<uint32_t>(p.at);
    point.rate = static_cast<uint16_t>(p.rate);
    out.push_back(point);
  }
  return out;
}

static void speedFromSpec() {
  struct Case { const char* name; std::vector<spec::Point> points; };
  const std::vector<Case> cases = {
      {"no points", {}},
      {"one point", {{4000, 250}}},
      {"one point at 0", {{0, 25}}},
      {"two points", {{0, 100}, {10000, 200}}},
      {"several, before and after", {{2000, 50}, {5000, 400}, {9000, 25}, {12000, 133}}},
      {"a steep climb over 1 ms", {{1000, 25}, {1001, 400}}},
  };
  const uint32_t times[] = {0, 1, 999, 1000, 1001, 1500, 2000, 3333, 5000, 7777, 9000, 11999, 12000, 30000};
  for (const Case& c : cases) {
    const std::vector<LwTimelineSpeedPoint> points = speedPoints(c.points);
    const LwTimelineSpeedPoint* data = points.empty() ? nullptr : points.data();
    const uint8_t count = static_cast<uint8_t>(points.size());
    for (const uint32_t t : times) {
      current = std::string("speed ") + c.name + " at " + std::to_string(t);
      CHECK_EQ(lwTimelineRateAt(data, count, t), spec::rate(c.points, t));
      CHECK_EQ(lwTimelineWarpedMs(data, count, t), spec::warped(c.points, t));
    }
    current = std::string("speed ") + c.name + ": every millisecond to 13 s";
    bool same = true;
    for (uint32_t t = 0; t <= 13000; t++) {
      if (lwTimelineWarpedMs(data, count, t) != spec::warped(c.points, t)) same = false;
    }
    CHECK_EQ(same, 1);
  }
  current = "a 3600 s Moment at 400% does not overflow";
  {
    const std::vector<spec::Point> flat = {{0, 400}};
    const std::vector<LwTimelineSpeedPoint> points = speedPoints(flat);
    CHECK_EQ(lwTimelineWarpedMs(points.data(), 1, 3600000u), 14400000);
    CHECK_EQ(lwTimelineWarpedMs(points.data(), 1, 3600000u), spec::warped(flat, 3600000));
    const std::vector<spec::Point> ramp = {{0, 25}, {1800000, 400}, {3600000, 400}};
    const std::vector<LwTimelineSpeedPoint> rampPoints = speedPoints(ramp);
    CHECK_EQ(lwTimelineWarpedMs(rampPoints.data(), 3, 3600000u), spec::warped(ramp, 3600000));
    CHECK_EQ(lwTimelineRateAt(rampPoints.data(), 3, 900000u), spec::rate(ramp, 900000));
  }
}

// Pattern time as the card moves it, frame by frame, against warped().
static void patternTimeOnTheCard() {
  LwTimelineMoment moments[2];
  moments[0].lengthMs = 10000;
  moments[0].fadeMs = 0;
  moments[0].fadeKind = LW_FADE_CUT;
  moments[1] = moments[0];
  const std::vector<spec::Point> line0 = {{0, 50}, {4000, 300}, {10000, 125}};
  const std::vector<spec::Point> line1 = {{2000, 400}, {6000, 25}};
  std::vector<LwTimelineSpeedPoint> speed = speedPoints(line0);
  for (const LwTimelineSpeedPoint& p : speedPoints(line1)) speed.push_back(p);
  moments[0].speedStart = 0;
  moments[0].speedCount = 3;
  moments[1].speedStart = 3;
  moments[1].speedCount = 2;

  for (const uint32_t frame : {1u, 16u, 33u, 47u}) {
    current = "pattern time over two Moments at " + std::to_string(frame) + " ms frames is exactly warped()";
    LwTimelinePlayer player;
    LwTimelinePatternTime pt;
    lwTimelineReset(player, 2, LW_TIMELINE_END_REPEAT);
    lwTimelineStart(player, 0, 1000);
    uint64_t pattern = 0;
    uint32_t last = 1000;
    pt.valid = false;
    lwTimelinePatternStep(pt, player, moments, speed.data(), 1000, 0, false);
    bool matched = true;
    for (uint32_t now = 1000 + frame; now <= 1000 + 20000; now += frame) {
      lwTimelineTick(player, moments, now);
      pattern += lwTimelinePatternStep(pt, player, moments, speed.data(), now, now - last, false);
      last = now;
      const uint32_t t = now - 1000;
      const long long want = t < 10000 ? spec::warped(line0, t)
                                       : spec::warped(line0, 10000) + spec::warped(line1, t - 10000);
      if (static_cast<long long>(pattern) != want) {
        if (matched) std::fprintf(stderr, "  [%s] at %u: %llu, want %lld\n", current.c_str(), t,
                                  static_cast<unsigned long long>(pattern), want);
        matched = false;
      }
    }
    CHECK_EQ(matched, 1);
  }

  current = "warped() never decreases, every ms of a falling, a rising and a multi-point line";
  {
    const std::vector<std::vector<spec::Point>> lines = {
        {{0, 400}, {6000, 25}},
        {{0, 25}, {6000, 400}},
        {{500, 300}, {1700, 40}, {2900, 400}, {4100, 25}, {5000, 100}},
    };
    for (const std::vector<spec::Point>& line : lines) {
      const std::vector<LwTimelineSpeedPoint> points = speedPoints(line);
      const uint8_t count = static_cast<uint8_t>(points.size());
      bool monotonic = true;
      bool matchesSpec = true;
      uint32_t previous = lwTimelineWarpedMs(points.data(), count, 0);
      for (uint32_t t = 1; t <= 7000; t++) {
        const uint32_t now = lwTimelineWarpedMs(points.data(), count, t);
        if (now < previous) monotonic = false;
        if (static_cast<long long>(now) != spec::warped(line, t)) matchesSpec = false;
        previous = now;
      }
      CHECK_EQ(monotonic, 1);
      CHECK_EQ(matchesSpec, 1);
    }
  }

  current = "the card's pattern step is never negative over every ms of a falling line";
  {
    LwTimelineMoment falling[1];
    falling[0].lengthMs = 6000;
    falling[0].fadeMs = 0;
    falling[0].fadeKind = LW_FADE_CUT;
    falling[0].speedStart = 0;
    falling[0].speedCount = 2;
    const std::vector<spec::Point> line = {{0, 400}, {6000, 25}};
    const std::vector<LwTimelineSpeedPoint> points = speedPoints(line);
    LwTimelinePlayer player;
    LwTimelinePatternTime pt;
    lwTimelineReset(player, 1, LW_TIMELINE_END_HOLD);
    lwTimelineStart(player, 0, 0);
    lwTimelinePatternStep(pt, player, falling, points.data(), 0, 0, false);
    uint64_t pattern = 0;
    bool exact = true;
    bool bounded = true;
    for (uint32_t now = 1; now < 6000; now++) {
      lwTimelineTick(player, falling, now);
      const uint32_t step = lwTimelinePatternStep(pt, player, falling, points.data(), now, 1, false);
      // A 1 ms frame at most 400% moves at most 4 ms: a wrapped negative
      // would show as a huge step.
      if (step > 5) bounded = false;
      pattern += step;
      if (static_cast<long long>(pattern) != spec::warped(line, now)) exact = false;
    }
    CHECK_EQ(bounded, 1);
    CHECK_EQ(exact, 1);
  }

  current = "Stay keeps the patterns moving at the rate the timer stopped on; Carry on does not jump";
  {
    LwTimelinePlayer player;
    LwTimelinePatternTime pt;
    lwTimelineReset(player, 2, LW_TIMELINE_END_REPEAT);
    lwTimelineStart(player, 0, 0);
    uint64_t pattern = 0;
    lwTimelinePatternStep(pt, player, moments, speed.data(), 0, 0, false);
    for (uint32_t now = 10; now <= 4000; now += 10) pattern += lwTimelinePatternStep(pt, player, moments, speed.data(), now, 10, false);
    CHECK_EQ(pattern, spec::warped(line0, 4000));
    lwTimelineStay(player, moments, 4000);
    for (uint32_t now = 4010; now <= 6000; now += 10) pattern += lwTimelinePatternStep(pt, player, moments, speed.data(), now, 10, false);
    CHECK_EQ(pt.rate, 300);
    CHECK_EQ(pattern, spec::warped(line0, 4000) + 2000 * 300 / 100);
    lwTimelineCarryOn(player, 6000);
    const uint64_t before = pattern;
    for (uint32_t now = 6010; now <= 7000; now += 10) pattern += lwTimelinePatternStep(pt, player, moments, speed.data(), now, 10, false);
    CHECK_EQ(pattern - before, spec::warped(line0, 5000) - spec::warped(line0, 4000));
  }

  current = "a goto restarts the Moment's warped time at 0";
  {
    LwTimelinePlayer player;
    LwTimelinePatternTime pt;
    lwTimelineReset(player, 2, LW_TIMELINE_END_REPEAT);
    lwTimelineStart(player, 0, 0);
    uint64_t pattern = 0;
    lwTimelinePatternStep(pt, player, moments, speed.data(), 0, 0, false);
    for (uint32_t now = 10; now <= 3000; now += 10) pattern += lwTimelinePatternStep(pt, player, moments, speed.data(), now, 10, false);
    lwTimelineGoto(player, moments, 1, 3000);
    const uint64_t at = pattern;
    for (uint32_t now = 3010; now <= 6000; now += 10) pattern += lwTimelinePatternStep(pt, player, moments, speed.data(), now, 10, false);
    CHECK_EQ(pattern - at, spec::warped(line1, 3000));
    CHECK_EQ(pt.rate, spec::rate(line1, 3000));
  }

  current = "in a dark fade the outgoing keeps its final rate until the swap";
  {
    LwTimelineMoment dark[2];
    dark[0] = moments[0];
    dark[1] = moments[1];
    dark[1].fadeKind = LW_FADE_DARK;
    dark[1].fadeMs = 2000;
    LwTimelinePlayer player;
    LwTimelinePatternTime pt;
    lwTimelineReset(player, 2, LW_TIMELINE_END_REPEAT);
    lwTimelineStart(player, 0, 0);
    uint64_t pattern = 0;
    lwTimelinePatternStep(pt, player, dark, speed.data(), 0, 0, false);
    for (uint32_t now = 10; now <= 13000; now += 10) {
      lwTimelineTick(player, dark, now);
      const LwTimelineState state = lwTimelinePlayerState(player, dark, nullptr, now);
      const bool holding = state.mode == LW_TIMELINE_DARK && state.showingOut;
      pattern += lwTimelinePatternStep(pt, player, dark, speed.data(), now, 10, holding);
      if (now == 10990) CHECK_EQ(pt.rate, 125);
      if (now == 11000) {
        // 1000 ms of the outgoing look at its final rate (125%), then the swap.
        CHECK_EQ(pattern, spec::warped(line0, 10000) + 1000 * 125 / 100);
        CHECK_EQ(pt.rate, spec::rate(line1, 1000));
      }
    }
    CHECK_EQ(pattern,
             spec::warped(line0, 10000) + 1000 * 125 / 100 + (spec::warped(line1, 3000) - spec::warped(line1, 1000)));
  }

  current = "no speed line: pattern time is wall time";
  {
    LwTimelineMoment plain[1];
    plain[0].lengthMs = 5000;
    LwTimelinePlayer player;
    LwTimelinePatternTime pt;
    lwTimelineReset(player, 1, LW_TIMELINE_END_REPEAT);
    lwTimelineStart(player, 0, 0);
    uint64_t pattern = 0;
    lwTimelinePatternStep(pt, player, plain, nullptr, 0, 0, false);
    for (uint32_t now = 7; now <= 21000; now += 7) {
      lwTimelineTick(player, plain, now);
      pattern += lwTimelinePatternStep(pt, player, plain, nullptr, now, 7, false);
    }
    CHECK_EQ(pattern, 21000 - 21000 % 7);
  }
}

// A wipe (and a dissolve) between two Moments of one arrangement, driven as
// main.cpp drives it: the change keeps every layer's picture, the new look
// renders, and each frame mixes light by light. No light steps back toward
// the outgoing colour, the first frame is the outgoing picture and the last
// the incoming one.
static void sweepBetweenMoments() {
  const uint32_t zoneLength[2] = {41, 5};
  const uint32_t zoneStart[2] = {0, 41};
  const uint32_t total = 46;
  struct Line {
    const uint32_t* starts;
    const uint32_t* lengths;
    void operator()(uint8_t zone, const std::function<void(uint32_t, uint32_t)>& fn) const {
      // Zone 0 is two ranges, listed last-part first, so the line crosses them.
      if (zone == 0) {
        fn(starts[0] + 20, lengths[0] - 20);
        fn(starts[0], 20);
      } else {
        fn(starts[zone], lengths[zone]);
      }
    }
  };
  const Line line{zoneStart, zoneLength};
  for (const uint8_t kind : {static_cast<uint8_t>(LW_FADE_WIPE), static_cast<uint8_t>(LW_FADE_DISSOLVE)}) {
    for (uint8_t dir = LW_WIPE_FORWARD; dir <= LW_WIPE_IN; dir++) {
      if (kind == LW_FADE_DISSOLVE && dir != LW_WIPE_FORWARD) continue;
      current = std::string(kindName(kind)) + " " + lwTimelineWipeDirName(dir) + " between two Moments of one arrangement";
      LwTimelineMoment moments[2];
      for (LwTimelineMoment& m : moments) {
        m.lengthMs = 10000;
        m.fadeMs = 3000;
        m.fadeKind = kind;
        m.fadeDir = dir;
        m.compKey = 0;
      }
      const uint8_t colour[2][2][3] = {{{250, 10, 0}, {0, 0, 0}}, {{0, 200, 120}, {255, 255, 255}}};
      std::vector<uint8_t> live(3 * total), kept(3 * total), shown(3 * total);
      uint8_t showing = 0;
      auto render = [&]() {
        for (uint8_t z = 0; z < 2; z++)
          for (uint32_t p = 0; p < zoneLength[z]; p++) std::memcpy(&live[3 * (zoneStart[z] + p)], colour[showing][z], 3);
      };
      LwTimelinePlayer player;
      LwTimelineLayerMixes mixes;
      lwTimelineReset(player, 2, LW_TIMELINE_END_REPEAT);
      lwTimelineStart(player, 0, 0);
      uint32_t applied = player.generation;
      render();
      bool backwards = false;
      bool firstIsOutgoing = false;
      bool lastIsIncoming = false;
      bool sawMix = false;
      for (uint32_t now = 9990; now <= 13100; now++) {
        lwTimelineTick(player, moments, now);
        bool changedNow = false;
        if (player.generation != applied) {
          applied = player.generation;
          changedNow = true;
          const LwTimelineState state = lwTimelinePlayerState(player, moments, nullptr, now);
          CHECK_EQ(state.mode, LW_TIMELINE_LAYERS);
          CHECK_EQ(state.fadeKind, kind);
          lwTimelineSwapLayers(mixes, 2, now, player.fadeStartedAtMs, state.fadeMs, live.data(), kept.data(), line,
                               [](uint8_t) {}, [&]() { showing = 1; render(); }, [](uint8_t) { return true; },
                               state.fadeKind, state.fadeDir);
          CHECK_EQ(mixes.kind[0], kind);
        }
        render();
        if (mixes.mask) sawMix = true;
        lwTimelineApplyLayerMixes(mixes, 2, now, live.data(), kept.data(), line, line);
        if (changedNow) {
          // The change frame (e = 0): the outgoing picture, untouched.
          firstIsOutgoing = true;
          for (uint8_t z = 0; z < 2; z++)
            for (uint32_t p = 0; p < zoneLength[z]; p++)
              if (std::memcmp(&live[3 * (zoneStart[z] + p)], colour[0][z], 3) != 0) firstIsOutgoing = false;
        }
        if (showing == 1 && now > player.fadeStartedAtMs) {
          // Every channel moves only toward the incoming colour.
          for (uint8_t z = 0; z < 2; z++) {
            for (uint32_t p = 0; p < zoneLength[z]; p++) {
              for (int ch = 0; ch < 3; ch++) {
                const size_t at = 3 * (zoneStart[z] + p) + ch;
                const int target = colour[1][z][ch];
                if (std::abs(target - live[at]) > std::abs(target - shown[at])) backwards = true;
              }
            }
          }
        }
        shown = live;
      }
      lastIsIncoming = true;
      for (uint8_t z = 0; z < 2; z++)
        for (uint32_t p = 0; p < zoneLength[z]; p++)
          if (std::memcmp(&live[3 * (zoneStart[z] + p)], colour[1][z], 3) != 0) lastIsIncoming = false;
      CHECK_EQ(sawMix, 1);
      CHECK_EQ(firstIsOutgoing, 1);
      CHECK_EQ(backwards, 0);
      CHECK_EQ(lastIsIncoming, 1);
      CHECK_EQ(mixes.mask, 0);
    }
  }
  current = "a blend keeps the fast path: one amount for every light";
  {
    LwTimelineLayerMixes mixes;
    lwTimelineLayerMixBegin(mixes, 0, 0, 1000, LW_FADE_BLEND, LW_WIPE_BACK);
    CHECK_EQ(mixes.kind[0], LW_FADE_BLEND);
    CHECK_EQ(mixes.dir[0], LW_WIPE_FORWARD);
    CHECK_EQ(lwTimelineSweepMask(mixes), 0);
    lwTimelineLayerMixBegin(mixes, 3, 0, 1000, LW_FADE_DARK, LW_WIPE_BACK);
    CHECK_EQ(mixes.kind[3], LW_FADE_BLEND);
    lwTimelineLayerMixBegin(mixes, 4, 0, 1000, LW_FADE_DISSOLVE, LW_WIPE_BACK);
    CHECK_EQ(mixes.dir[4], LW_WIPE_FORWARD);
    CHECK_EQ(lwTimelineSweepMask(mixes), 1u << 4);
  }
}

// Wipe and Dissolve in the evaluator: a Blend in every way but the spread.
static void sweepStates() {
  LwTimelineMoment moments[2];
  for (LwTimelineMoment& m : moments) {
    m.lengthMs = 10000;
    m.fadeMs = 2000;
  }
  moments[1].fadeKind = LW_FADE_WIPE;
  moments[1].fadeDir = LW_WIPE_IN;
  LwTimelinePlayer player;
  current = "a wipe to another arrangement is a held-picture mix that names the wipe";
  lwTimelineReset(player, 2, LW_TIMELINE_END_REPEAT);
  lwTimelineStart(player, 0, 0);
  lwTimelineTick(player, moments, 10500);
  {
    const LwTimelineState s = lwTimelinePlayerState(player, moments, nullptr, 10500);
    CHECK_EQ(s.mode, LW_TIMELINE_HELD);
    CHECK_EQ(s.fadeKind, LW_FADE_WIPE);
    CHECK_EQ(s.fadeDir, LW_WIPE_IN);
    CHECK_EQ(s.pictureAmount, lwTimelineEase8(500, 2000));
  }
  current = "a goto is always a blend, whatever the Moment's own fade";
  lwTimelineGoto(player, moments, 1, 12000);
  {
    const LwTimelineState s = lwTimelinePlayerState(player, moments, nullptr, 12100);
    CHECK_EQ(s.fadeKind, LW_FADE_BLEND);
    CHECK_EQ(s.fadeDir, LW_WIPE_FORWARD);
  }
  current = "a dissolve spreads the same whatever direction it carries";
  moments[1].fadeKind = LW_FADE_DISSOLVE;
  moments[1].fadeDir = LW_WIPE_FORWARD;
  lwTimelineReset(player, 2, LW_TIMELINE_END_REPEAT);
  lwTimelineStart(player, 0, 0);
  lwTimelineTick(player, moments, 10500);
  {
    const LwTimelineState s = lwTimelinePlayerState(player, moments, nullptr, 10500);
    CHECK_EQ(s.fadeKind, LW_FADE_DISSOLVE);
    CHECK_EQ(s.fadeDir, LW_WIPE_FORWARD);
  }
}

// What the card keeps from the wire, and that the stored text reads back the
// same: the card keeps the posted project text and parses it again at boot
// with the lenient walk, so strict and lenient must keep the same entries.
static void decodeRoundTwo() {
  const char* json = R"({"timeline":{"v":1,
    "fades":[{"id":"ocean","ms":3000,"kind":"wipe","dir":"out"},
             {"id":"comp-rings","ms":4000,"kind":"dissolve","dir":"back"}],
    "cues":[{"id":"comp-rings","at":1000,"zone":"z1","fadeMs":500,"kind":"wipe","dir":"in","look":{"patternId":"a"}},
            {"id":"comp-rings","at":2000,"zone":"z3","fadeMs":500,"kind":"dissolve","look":{"patternId":"b"}},
            {"id":"comp-rings","at":3000,"zone":"z3","fadeMs":500,"kind":"dark","look":{"patternId":"c"}},
            {"id":"comp-rings","at":4000,"zone":"z1","fadeMs":500,"kind":"sparkle","dir":"sideways","look":{"patternId":"d"}}],
    "speed":[{"id":"ocean","at":0,"rate":25},{"id":"ocean","at":30000,"rate":400},{"id":"comp-rings","at":60000,"rate":150}]}})";
  const std::vector<std::string> want = {
      "fade ocean 3000 wipe out",
      "fade comp-rings 4000 dissolve",
      "cue comp-rings 1000 0 500 a wipe in",
      "cue comp-rings 2000 2 500 b dissolve",
      "cue comp-rings 3000 2 500 c",
      "cue comp-rings 4000 0 500 d",
      "speed ocean 0 25",
      "speed ocean 30000 400",
      "speed comp-rings 60000 150",
  };
  for (const bool strict : {true, false}) {
    current = std::string("decode round two, ") + (strict ? "strict" : "boot");
    Sink sink;
    std::string message;
    CHECK_EQ(decode(json, strict, sink, message), 1);
    CHECK_STR(message, "");
    CHECK_EQ(sink.log.size(), want.size());
    for (size_t i = 0; i < want.size() && i < sink.log.size(); i++) CHECK_STR(sink.log[i], want[i]);
  }
  current = "decode: an unknown fade kind plays as blend, and absent is blend";
  {
    Sink sink;
    std::string message;
    CHECK_EQ(decode(R"({"timeline":{"fades":[{"id":"ocean","ms":10,"kind":"swirl","dir":"out"},{"id":"comp-rings","ms":20}]}})",
                    true, sink, message), 1);
    CHECK_EQ(sink.log.size(), 2);
    if (sink.log.size() == 2) {
      CHECK_STR(sink.log[0], "fade ocean 10 blend");
      CHECK_STR(sink.log[1], "fade comp-rings 20 blend");
    }
  }
  current = "decode: the boot walk drops a malformed speed point and keeps the rest";
  {
    Sink sink;
    std::string message;
    CHECK_EQ(decode(R"({"timeline":{"speed":[{"id":"ocean","at":0,"rate":10},{"id":"gone","at":0,"rate":100},
      {"id":"ocean","at":99999,"rate":100},{"id":"ocean","at":5,"rate":"fast"},{"id":"ocean","at":7,"rate":399}]}})",
                    false, sink, message), 1);
    CHECK_EQ(sink.log.size(), 1);
    if (sink.log.size() == 1) CHECK_STR(sink.log[0], "speed ocean 7 399");
  }
  current = "decode: 64 speed points fit";
  {
    std::string speeds = R"({"timeline":{"speed":[)";
    for (int i = 0; i < 64; i++) {
      if (i) speeds += ",";
      speeds += R"({"id":"ocean","at":)" + std::to_string(i * 400) + R"(,"rate":)" + std::to_string(25 + i * 5) + "}";
    }
    speeds += "]}}";
    Sink sink;
    std::string message;
    CHECK_EQ(decode(speeds.c_str(), true, sink, message), 1);
    CHECK_EQ(sink.log.size(), 64);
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
  goldenRoundTwo(golden.as<JsonObjectConst>());
  lightAmountsFromSpec();
  speedFromSpec();
  patternTimeOnTheCard();
  sweepBetweenMoments();
  sweepStates();
  decodeRoundTwo();

  const size_t total = golden["ease"].size() + golden["brightness"].size() + golden["shuffle"].size() +
                       golden["shuffleWalks"].size() + golden["momentsFromPlaylist"].size() + golden["states"].size();
  std::printf("timeline golden: %zu golden cases (%d of %zu states), %d checks, %d failed\n", total, covered,
              golden["states"].size(), checks, failures);
  return failures ? 1 : 0;
}
