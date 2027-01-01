#pragma once
// The light of a day, as pure sums: soft in the daytime, bright from dusk, a low
// ember late at night. The same sums as lightweaver/src/lib/dayLight.js, which
// draws the picture an owner sets it by; tests/day-light.mjs runs both and
// compares them. Contract: docs/day-light.md.
#include <cmath>
#include <cstdint>
#include <cstring>

namespace lightweaver {

constexpr uint8_t kDayLightVersion = 1;  // capabilities.dayLight
constexpr int kDayMinutes = 1440;
constexpr int kDayFadeMinutes = 30;
constexpr int kDayGapMinutes = 60;
constexpr uint8_t kDayMaxOffsets = 7;
// A clock that has never been set reads 1970, so any date before this is no time.
constexpr int64_t kDayFirstEpoch = 1767225600LL;  // 2026-01-01
constexpr int64_t kDayLastEpoch = 4102444800LL;   // 2100-01-01

enum DayLevelId : uint8_t { DAY_OFF = 0, DAY_EMBER = 1, DAY_SOFT = 2, DAY_BRIGHT = 3, DAY_LEVEL_COUNT = 4 };
struct DayLevel { const char* name; double level; double ember; };
inline const DayLevel& dayLevel(uint8_t id) {
  static const DayLevel levels[DAY_LEVEL_COUNT] = {
      {"off", 0.0, 0.0}, {"ember", 0.15, 1.0}, {"soft", 0.45, 0.0}, {"bright", 1.0, 0.0}};
  return levels[id < DAY_LEVEL_COUNT ? id : uint8_t(DAY_BRIGHT)];
}
inline int dayLevelFromName(const char* name) {
  for (uint8_t id = 0; name && id < DAY_LEVEL_COUNT; id++)
    if (!strcmp(name, dayLevel(id).name)) return id;
  return -1;
}
inline const char* dayPartName(uint8_t part) {
  return part == 0 ? "morning" : part == 1 ? "evening" : "night";
}

// Stored in flash byte for byte, so it is packed and versioned.
#pragma pack(push, 1)
struct DayPlan {
  uint8_t version = kDayLightVersion;
  uint8_t on = 0;
  int16_t at[3] = {7 * 60, 18 * 60, 22 * 60 + 30};  // morning, evening, night
  uint8_t level[3] = {DAY_SOFT, DAY_BRIGHT, DAY_EMBER};
  uint8_t sun = 0;       // the evening starts at sunset
  uint8_t hasPlace = 0;  // whole degrees, for the sunset only
  int16_t lat = 0;
  int16_t lon = 0;
};
// The clock's distance from UTC and every known change of it, oldest first.
struct DayOffsets {
  uint8_t count = 0;
  int64_t from[kDayMaxOffsets] = {};
  int16_t minutes[kDayMaxOffsets] = {};
};
struct DayStore {
  DayPlan plan;
  DayOffsets offsets;
};
#pragma pack(pop)

inline int dayWrap(int minutes) { return ((minutes % kDayMinutes) + kDayMinutes) % kDayMinutes; }
inline int dayMinutesUntil(int from, int to) { return dayWrap(to - from); }

/** In order, each at least an hour after the one before. */
inline bool dayPlanFits(const DayPlan& plan) {
  if (plan.version != kDayLightVersion || (plan.sun && !plan.hasPlace)) return false;
  if (plan.lat < -90 || plan.lat > 90 || plan.lon < -180 || plan.lon > 180) return false;
  int sum = 0;
  for (int i = 0; i < 3; i++) {
    if (plan.at[i] < 0 || plan.at[i] >= kDayMinutes || plan.level[i] >= DAY_LEVEL_COUNT) return false;
    const int gap = dayMinutesUntil(plan.at[i], plan.at[(i + 1) % 3]);
    if (gap < kDayGapMinutes) return false;
    sum += gap;
  }
  return sum == kDayMinutes;
}
inline bool dayOffsetsFit(const DayOffsets& offsets) {
  if (offsets.count < 1 || offsets.count > kDayMaxOffsets) return false;
  for (uint8_t i = 0; i < offsets.count; i++) {
    if (offsets.minutes[i] < -900 || offsets.minutes[i] > 900) return false;
    if (i && offsets.from[i] <= offsets.from[i - 1]) return false;
  }
  return true;
}
inline bool dayEpochFits(int64_t epoch) { return epoch >= kDayFirstEpoch && epoch < kDayLastEpoch; }

inline int dayOffsetAt(const DayOffsets& offsets, int64_t epoch) {
  int minutes = offsets.count ? offsets.minutes[0] : 0;
  for (uint8_t i = 0; i < offsets.count; i++)
    if (epoch >= offsets.from[i]) minutes = offsets.minutes[i];
  return minutes;
}

/** Minutes after UTC midnight that the sun sets; false where it does not set that day. */
inline bool daySunsetUtc(int64_t epoch, int lat, int lon, double& minutes) {
  const double pi = 3.14159265358979323846;
  const double rad = pi / 180.0;
  const double days = double(epoch / 86400 - 10957);
  const double turn = 2.0 * pi * (std::fmod(days, 365.2425) + 0.5) / 365.2425;
  const double equation = 229.18 * (0.000075 + 0.001868 * std::cos(turn) - 0.032077 * std::sin(turn)
      - 0.014615 * std::cos(2 * turn) - 0.040849 * std::sin(2 * turn));
  const double tilt = 0.006918 - 0.399912 * std::cos(turn) + 0.070257 * std::sin(turn)
      - 0.006758 * std::cos(2 * turn) + 0.000907 * std::sin(2 * turn)
      - 0.002697 * std::cos(3 * turn) + 0.00148 * std::sin(3 * turn);
  const double up = std::cos(90.833 * rad) / (std::cos(lat * rad) * std::cos(tilt)) -
      std::tan(lat * rad) * std::tan(tilt);
  if (!(up >= -1.0 && up <= 1.0)) return false;
  minutes = 720.0 - 4.0 * (lon - std::acos(up) / rad) - equation;
  return true;
}

/** When the evening starts that day: the time set, or sunset kept an hour inside its neighbours. */
inline int dayEveningAt(const DayPlan& plan, int64_t epoch, int offsetMinutes) {
  if (!plan.sun || !plan.hasPlace) return plan.at[1];
  const int64_t localMidnight = (epoch + offsetMinutes * 60) / 86400 * 86400 - offsetMinutes * 60;
  double utc = 0;
  if (!daySunsetUtc(localMidnight + 43200, plan.lat, plan.lon, utc)) return plan.at[1];
  const int room = dayMinutesUntil(plan.at[0], plan.at[2]);
  const int wanted = dayMinutesUntil(plan.at[0], dayWrap(int(std::floor(utc + offsetMinutes + 0.5))));
  // Outside its own stretch of the day, it goes to whichever end is nearer.
  int kept = wanted < room ? wanted : (wanted - room < kDayMinutes - wanted ? room : 0);
  if (kept < kDayGapMinutes) kept = kDayGapMinutes;
  if (kept > room - kDayGapMinutes) kept = room - kDayGapMinutes;
  return dayWrap(plan.at[0] + kept);
}

struct DayLight { uint8_t part; double level; double ember; int nextAt; };

/** The light at a time of day in minutes (may be a fraction). */
inline DayLight dayLightAt(const DayPlan& plan, double minutes, int evening) {
  const int starts[3] = {plan.at[0], evening, plan.at[2]};
  uint8_t part = 0;
  double since = kDayMinutes;
  for (uint8_t i = 0; i < 3; i++) {
    double past = std::fmod(minutes - starts[i], double(kDayMinutes));
    if (past < 0) past += kDayMinutes;
    if (past < since) { since = past; part = i; }
  }
  const DayLevel& now = dayLevel(plan.level[part]);
  const DayLevel& before = dayLevel(plan.level[(part + 2) % 3]);
  const double t = since < kDayFadeMinutes ? since / kDayFadeMinutes : 1.0;
  const double eased = t * t * (3.0 - 2.0 * t);
  return {part, before.level + (now.level - before.level) * eased,
          before.ember + (now.ember - before.ember) * eased, starts[(part + 1) % 3]};
}

/** One light turned toward ember, weight 0..256. Its movement stays; it never draws more than it did. */
inline void dayEmber(uint8_t& r, uint8_t& g, uint8_t& b, uint16_t weight) {
  if (weight == 0) return;
  const uint32_t top = r > g ? (r > b ? r : b) : (g > b ? g : b);
  const uint32_t total = (uint32_t(r) + g + b) * 255U / 367U;
  const uint32_t v = top < total ? top : total;
  const uint32_t keep = 256U - weight;
  r = uint8_t((r * keep + v * weight) >> 8);
  g = uint8_t((g * keep + v * 92U / 255U * weight) >> 8);
  b = uint8_t((b * keep + v * 20U / 255U * weight) >> 8);
}

/** Move the light in use toward the light asked for, so a change never jumps. */
inline double daySlew(double from, double to, double most) {
  if (to > from + most) return from + most;
  if (to < from - most) return from - most;
  return to;
}

// ---- the calendar the clock part (DS3231) counts in, always UTC ----
inline int64_t dayEpochFromCivil(int year, int month, int day, int hour, int minute, int second) {
  year -= month <= 2;
  const int era = year / 400;
  const int yoe = year - era * 400;
  const int doy = (153 * (month + (month > 2 ? -3 : 9)) + 2) / 5 + day - 1;
  const int doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
  return (int64_t(era) * 146097 + doe - 719468) * 86400 + hour * 3600 + minute * 60 + second;
}
/** Registers 0..6 to an epoch, 0 when they are not a date this century. */
inline int64_t dayEpochFromChip(const uint8_t (&reg)[7]) {
  const auto bcd = [](uint8_t v) { return (v >> 4) * 10 + (v & 15); };
  const int second = bcd(reg[0] & 0x7f), minute = bcd(reg[1] & 0x7f), hour = bcd(reg[2] & 0x3f);
  const int date = bcd(reg[4] & 0x3f), month = bcd(reg[5] & 0x1f), year = 2000 + bcd(reg[6]);
  if ((reg[2] & 0x40) || second > 59 || minute > 59 || hour > 23 || date < 1 || date > 31 || month < 1 || month > 12) return 0;
  const int64_t epoch = dayEpochFromCivil(year, month, date, hour, minute, second);
  return dayEpochFits(epoch) ? epoch : 0;
}
inline void dayChipFromEpoch(int64_t epoch, uint8_t (&reg)[7]) {
  const auto bcd = [](int v) { return uint8_t((v / 10) << 4 | (v % 10)); };
  const int64_t days = epoch / 86400;
  const int rest = int(epoch % 86400);
  const int64_t z = days + 719468;
  const int64_t era = z / 146097;
  const int doe = int(z - era * 146097);
  const int yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
  const int doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
  const int mp = (5 * doy + 2) / 153;
  const int month = mp < 10 ? mp + 3 : mp - 9;
  const int year = int(era * 400) + yoe + (month <= 2);
  reg[0] = bcd(rest % 60);
  reg[1] = bcd(rest / 60 % 60);
  reg[2] = bcd(rest / 3600);
  reg[3] = uint8_t((days + 4) % 7 + 1);
  reg[4] = bcd(doy - (153 * mp + 2) / 5 + 1);
  reg[5] = bcd(month);
  reg[6] = bcd(year % 100);
}

}  // namespace lightweaver
