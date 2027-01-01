#include "LightweaverDay.h"

#include <Preferences.h>
#include <Wire.h>
#include <sys/time.h>
#include <time.h>

#include "LightweaverDayLight.h"

using namespace lightweaver;

namespace {

// Its own key, like the card's name: a project save, a clear or a card update
// leaves the day alone. Only a factory reset removes it.
constexpr const char* kNamespace = "lightweaver";
constexpr const char* kKey = "dayLight";
constexpr uint8_t kChipAddress = 0x68;
constexpr uint32_t kPreviewMs = 20000;

DayStore store;
bool dayGiven = false;  // an owner has set a day on this card
bool chipFound = false;
bool held = false;
uint8_t heldPart = 0;
int previewMinute = -1;
uint32_t previewUntilMs = 0;
uint32_t lastTickMs = 0;
double levelNow = 1.0;
double emberNow = 0.0;
bool settled = false;  // false until the first tick, which takes the light as it is

int64_t clockNow() {
  const int64_t epoch = int64_t(time(nullptr));
  return dayEpochFits(epoch) && store.offsets.count ? epoch : 0;
}

struct Moment { int offset; double minutes; int evening; DayLight light; };
Moment momentAt(int64_t epoch, int previewAt = -1) {
  // The sun is looked up once a minute, not every frame.
  static int64_t eveningMinute = -1;
  static DayStore eveningFor;
  static int evening = 0;
  Moment m{};
  m.offset = dayOffsetAt(store.offsets, epoch);
  if (eveningMinute != epoch / 60 || memcmp(&eveningFor, &store, sizeof store)) {
    evening = dayEveningAt(store.plan, epoch, m.offset);
    eveningMinute = epoch / 60;
    memcpy(&eveningFor, &store, sizeof store);
  }
  m.evening = evening;
  m.minutes = previewAt >= 0 ? double(previewAt)
      : double((epoch + int64_t(m.offset) * 60) % 86400) / 60.0;
  m.light = dayLightAt(store.plan, m.minutes, evening);
  return m;
}

bool saveStore(const DayStore& next, bool given) {
  if (given == dayGiven && !memcmp(&next, &store, sizeof next)) return true;
  Preferences prefs;
  if (!prefs.begin(kNamespace, false)) return false;
  const bool ok = prefs.putBytes(kKey, &next, sizeof next) == sizeof next;
  prefs.end();
  if (ok) { memcpy(&store, &next, sizeof store); dayGiven = given; }
  return ok;
}

bool pinTaken(const RuntimeConfig& config, int pin) {
  for (uint8_t i = 0; i < config.outputCount && i < LW_MAX_OUTPUTS; i++)
    if (config.outputs[i].enabled && config.outputs[i].pin == pin) return true;
  const ControlsConfig& c = config.controls;
  const int used[] = {c.encoderA, c.encoderB, c.encoderPress, c.encoderPressAlt,
                      c.previous, c.next, c.blackout, c.brightness, c.statusLed};
  for (int other : used) if (other == pin) return true;
  return false;
}

bool chipRegisters(uint8_t first, uint8_t* into, uint8_t count) {
  Wire.beginTransmission(kChipAddress);
  Wire.write(first);
  if (Wire.endTransmission() != 0 || Wire.requestFrom(int(kChipAddress), int(count)) != count) return false;
  for (uint8_t i = 0; i < count; i++) into[i] = uint8_t(Wire.read());
  return true;
}
int64_t chipRead() {
  uint8_t reg[7], status = 0;
  if (!chipRegisters(0x0F, &status, 1) || !chipRegisters(0x00, reg, 7)) return 0;
  // Bit 7: the clock stopped at some point (a flat or missing coin cell).
  return (status & 0x80) ? 0 : dayEpochFromChip(reg);
}
void chipWrite(int64_t epoch) {
  uint8_t reg[7], status = 0;
  dayChipFromEpoch(epoch, reg);
  Wire.beginTransmission(kChipAddress);
  Wire.write(uint8_t(0x00));
  Wire.write(reg, sizeof reg);
  if (Wire.endTransmission() != 0 || !chipRegisters(0x0F, &status, 1)) return;
  Wire.beginTransmission(kChipAddress);
  Wire.write(uint8_t(0x0F));
  Wire.write(uint8_t(status & 0x7F));
  Wire.endTransmission();
}

void setClock(int64_t epoch) {
  timeval tv{};
  tv.tv_sec = time_t(epoch);
  settimeofday(&tv, nullptr);
}

void addReport(JsonObject report) {
  const int64_t epoch = clockNow();
  const bool on = dayGiven && store.plan.on;
  report["on"] = on;
  report["known"] = epoch != 0;
  report["held"] = on && epoch != 0 && held;
  report["chip"] = chipFound;
  if (!epoch) return;
  const Moment m = momentAt(epoch);
  report["epoch"] = epoch;
  report["offset"] = m.offset;
  report["part"] = dayPartName(m.light.part);
  report["light"] = dayLevel(store.plan.level[m.light.part]).name;
  report["nextAt"] = m.light.nextAt;
  report["level"] = on && !held ? m.light.level : 1.0;
  report["ember"] = on && !held ? m.light.ember : 0.0;
}

bool readPlan(JsonObjectConst from, DayPlan& plan) {
  plan = DayPlan{};
  plan.on = from["on"].is<bool>() && from["on"].as<bool>();
  for (uint8_t i = 0; i < 3; i++) {
    JsonObjectConst part = from[dayPartName(i)].as<JsonObjectConst>();
    const int level = dayLevelFromName(part["level"].as<const char*>());
    if (!part["at"].is<int16_t>() || level < 0) return false;
    plan.at[i] = part["at"].as<int16_t>();
    plan.level[i] = uint8_t(level);
  }
  JsonObjectConst place = from["place"].as<JsonObjectConst>();
  if (place["lat"].is<int16_t>() && place["lon"].is<int16_t>()) {
    plan.hasPlace = 1;
    plan.lat = place["lat"].as<int16_t>();
    plan.lon = place["lon"].as<int16_t>();
  }
  plan.sun = plan.hasPlace && from["evening"]["sun"].is<bool>() && from["evening"]["sun"].as<bool>();
  return dayPlanFits(plan);
}

bool readTime(JsonObjectConst from, int64_t& epoch, DayOffsets& offsets) {
  if (!from["epoch"].is<int64_t>() || !dayEpochFits(from["epoch"].as<int64_t>())) return false;
  epoch = from["epoch"].as<int64_t>();
  JsonArrayConst list = from["offsets"].as<JsonArrayConst>();
  if (list.size() < 1 || list.size() > kDayMaxOffsets) return false;
  offsets = DayOffsets{};
  for (JsonArrayConst entry : list) {
    if (entry.size() != 2 || !entry[0].is<int64_t>() || !entry[1].is<int16_t>()) return false;
    offsets.from[offsets.count] = entry[0].as<int64_t>();
    offsets.minutes[offsets.count++] = entry[1].as<int16_t>();
  }
  return dayOffsetsFit(offsets);
}

}  // namespace

void lightweaverDayBegin(const RuntimeConfig& config) {
  Preferences prefs;
  if (prefs.begin(kNamespace, true)) {
    DayStore saved;
    if (prefs.isKey(kKey) && prefs.getBytesLength(kKey) == sizeof saved &&
        prefs.getBytes(kKey, &saved, sizeof saved) == sizeof saved && dayPlanFits(saved.plan) &&
        (saved.offsets.count == 0 || dayOffsetsFit(saved.offsets))) {
      memcpy(&store, &saved, sizeof store);
      dayGiven = true;
    }
    prefs.end();
  }
  if (pinTaken(config, LW_CLOCK_SDA_PIN) || pinTaken(config, LW_CLOCK_SCL_PIN)) return;
  Wire.begin(int(LW_CLOCK_SDA_PIN), int(LW_CLOCK_SCL_PIN), 100000U);
  Wire.beginTransmission(kChipAddress);
  chipFound = Wire.endTransmission() == 0;
  if (!chipFound) {
    Wire.end();  // nothing wired: hand the pins back
    return;
  }
  // The part keeps the better time, also over a restart that kept the card's own.
  const int64_t epoch = chipRead();
  if (epoch) setClock(epoch);
}

void lightweaverDayTick(uint32_t nowMs) {
  const double seconds = settled ? double(nowMs - lastTickMs) / 1000.0 : 0.0;
  if (settled && seconds < 0.03) return;
  lastTickMs = nowMs;
  const bool previewing = previewMinute >= 0 && int32_t(previewUntilMs - nowMs) > 0;
  if (!previewing) previewMinute = -1;
  double level = 1.0, ember = 0.0;
  const int64_t epoch = clockNow();
  if (epoch && dayGiven && (store.plan.on || previewing)) {
    const Moment m = momentAt(epoch, previewing ? previewMinute : -1);
    if (held && !previewing && m.light.part != heldPart) held = false;
    if (!held || previewing) { level = m.light.level; ember = m.light.ember; }
  }
  if (!settled) {
    // At power-on the light starts where it belongs, with no flash of full light at night.
    levelNow = level;
    emberNow = ember;
    settled = true;
    return;
  }
  const double most = seconds * (previewing ? 2.0 : level > levelNow ? 1.0 : 0.25);
  levelNow = daySlew(levelNow, level, most);
  emberNow = daySlew(emberNow, ember, seconds * (previewing ? 2.0 : 0.5));
}

float lightweaverDayLevel() { return float(levelNow); }
uint16_t lightweaverDayEmberWeight() { return uint16_t(emberNow * 256.0 + 0.5); }

void lightweaverDayHold() {
  const int64_t epoch = clockNow();
  previewMinute = -1;
  if (!epoch || !dayGiven || !store.plan.on) return;
  heldPart = momentAt(epoch).light.part;
  held = true;
}

void lightweaverDayReport(JsonDocument& doc) {
  doc["capabilities"]["dayLight"] = kDayLightVersion;
  addReport(doc["day"].to<JsonObject>());
}

void lightweaverDayRead(JsonDocument& out) {
  if (dayGiven) {
    JsonObject day = out["day"].to<JsonObject>();
    day["on"] = store.plan.on != 0;
    for (uint8_t i = 0; i < 3; i++) {
      day[dayPartName(i)]["at"] = int(store.plan.at[i]);
      day[dayPartName(i)]["level"] = dayLevel(store.plan.level[i]).name;
    }
    day["evening"]["sun"] = store.plan.sun != 0;
    if (store.plan.hasPlace) {
      day["place"]["lat"] = int(store.plan.lat);
      day["place"]["lon"] = int(store.plan.lon);
    } else {
      day["place"] = nullptr;
    }
  } else {
    out["day"] = nullptr;
  }
  addReport(out["report"].to<JsonObject>());
}

bool lightweaverDayWrite(JsonObjectConst body, String& message) {
  DayStore next;
  memcpy(&next, &store, sizeof next);
  bool given = dayGiven;
  int64_t epoch = 0;
  if (!body["time"].isNull() && !readTime(body["time"].as<JsonObjectConst>(), epoch, next.offsets)) {
    message = "time does not fit";
    return false;
  }
  if (!body["day"].isNull()) {
    if (!readPlan(body["day"].as<JsonObjectConst>(), next.plan)) {
      message = "day does not fit";
      return false;
    }
    given = true;
  }
  if (body["on"].is<bool>()) {  // the switch on the card's own page
    next.plan.on = body["on"].as<bool>();
    given = true;
  }
  const bool planChanged = given != dayGiven || memcmp(&next.plan, &store.plan, sizeof next.plan);
  // The time alone is not worth a write to flash on a card nobody gave a day.
  if (given ? !saveStore(next, true) : false) {
    message = "the card could not save the day";
    return false;
  }
  if (!given) memcpy(&store, &next, sizeof store);
  if (epoch) {
    const bool wasKnown = clockNow() != 0;
    const int64_t drift = epoch - int64_t(time(nullptr));
    setClock(epoch);
    if (chipFound && (!wasKnown || drift > 1 || drift < -1)) chipWrite(epoch);
  }
  if (planChanged || body["follow"].as<bool>()) held = false;
  if (body["previewAt"].is<int16_t>()) {
    const int minute = body["previewAt"].as<int16_t>();
    if (minute >= 0 && minute < kDayMinutes) {
      previewMinute = minute;
      previewUntilMs = millis() + kPreviewMs;
    }
  } else if (planChanged || body["follow"].as<bool>()) {
    previewMinute = -1;
  }
  return true;
}
