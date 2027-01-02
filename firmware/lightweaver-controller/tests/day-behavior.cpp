// A week in the life of a card that follows the day, run on the real LightweaverDay.cpp.
#include <cassert>
#include <cmath>
#include <cstdio>
#include <limits>
#include "Arduino.h"
#include "ArduinoJson.h"
Board board;
#include "../src/LightweaverDay.cpp"

static RuntimeConfig config;
static const int64_t kNoon = 1798203600;  // 2026-12-25 13:00 UTC, 7 AM in Austin
static int64_t at(int hour, int minute = 0) { return kNoon - 7 * 3600 + hour * 3600 + minute * 60; }

static void wake() {  // what a start does to the module's own state
  store = DayStore{}; dayGiven = held = settled = chipFound = false; previewMinute = -1; levelNow = 1; emberNow = 0;
  lightweaverDayBegin(config);
  lightweaverDayTick(board.ms);
}
static void run(int seconds) {
  for (int i = 0; i < seconds * 20; i++) { board.ms += 50; if (i % 20 == 19 && board.clock) board.clock++; lightweaverDayTick(board.ms); }
}
static bool near(double a, double b) { return std::fabs(a - b) < 0.02; }
static bool light(double level, double ember) { return near(lightweaverDayLevel(), level) && near(lightweaverDayEmberWeight() / 256.0, ember); }
static JsonDocument timeBody(int64_t epoch) {
  JsonDocument body; body["time"]["epoch"] = epoch; body["time"]["offsets"] = {{0, -360}, {1805011200, -300}}; return body;
}
static JsonDocument dayBody(int64_t epoch, int eveningAt = 1080) {
  JsonDocument body = timeBody(epoch); JsonObject day = body["day"];
  day["on"] = true;
  day["morning"]["at"] = 420; day["morning"]["level"] = "soft";
  day["evening"]["at"] = eveningAt; day["evening"]["level"] = "bright"; day["evening"]["sun"] = false;
  day["night"]["at"] = 1350; day["night"]["level"] = "ember";
  return body;
}
static bool send(JsonDocument body) { String message; return lightweaverDayWrite(body, message); }
static JsonVariantConst report() { static JsonDocument doc; doc = JsonDocument(); lightweaverDayReport(doc); return JsonVariantConst(doc)["day"]; }

int main() {
  // A card nobody gave a day plays as it always did, and the time alone is not written to flash.
  wake(); assert(light(1, 0)); assert(!report()["on"].as<bool>());
  assert(send(timeBody(at(23)))); run(5); assert(light(1, 0)); assert(board.flashWrites == 0);
  // Given a day at 11:30 PM it goes down slowly, never in a jump.
  assert(send(dayBody(at(23, 30)))); assert(board.flashWrites == 1);
  run(1); assert(lightweaverDayLevel() > 0.7); run(6); assert(light(0.15, 1));
  assert(send(dayBody(board.clock))); assert(board.flashWrites == 1 && "the same day is not written twice");
  // A hand on the piece wins until the next part of the day.
  lightweaverDayHold(); run(3); assert(light(1, 0)); assert(report()["held"].as<bool>());
  board.clock = at(31, 45); run(5); assert(light(0.45, 0)); assert(!report()["held"].as<bool>());
  lightweaverDayHold(); run(3); assert(light(1, 0));
  JsonDocument follow; follow["follow"] = true; assert(send(follow)); run(4); assert(light(0.45, 0));
  // A look at another hour lasts 20 seconds.
  JsonDocument preview; preview["previewAt"] = 1420; assert(send(preview)); run(2); assert(light(0.15, 1)); run(24); assert(light(0.45, 0));
  // The clocks change by themselves.
  board.clock = 1805011200 - 60; assert(report()["offset"].as<int64_t>() == -360);
  board.clock = 1805011200; assert(report()["offset"].as<int64_t>() == -300);
  // A restart keeps the time: at night it starts low, with no flash.
  board.clock = at(48 + 2); wake(); assert(light(0.15, 1)); run(3); assert(light(0.15, 1));
  // A power cut loses it: the saved look at its usual brightness, and it says so.
  board.clock = 0; wake(); run(3); assert(light(1, 0)); assert(report()["on"].as<bool>() && !report()["known"].as<bool>());
  lightweaverDayHold(); assert(!report()["held"].as<bool>());
  // The next phone to open the page puts it right, with no flash write.
  const int writes = board.flashWrites; assert(send(timeBody(at(48 + 3)))); run(8); assert(light(0.15, 1)); assert(board.flashWrites == writes);
  // Nothing half-applied: a day that does not fit changes neither the day nor the clock.
  const int64_t before = board.clock; assert(!send(dayBody(at(100), 430))); assert(board.clock == before);
  JsonDocument wrong = timeBody(5); assert(!send(wrong)); assert(board.clock == before);
  // Switched off on the card's own page, it plays as always.
  JsonDocument off; off["on"] = false; assert(send(off)); run(3); assert(light(1, 0));
  JsonDocument on; on["on"] = true; assert(send(on)); run(8); assert(light(0.15, 1));
  // With the clock part: it is set by a phone, and a power cut no longer matters.
  board.chipWired = true; board.chip[0x0F] = 0x80; wake(); assert(report()["chip"].as<bool>());
  assert(send(timeBody(at(48 + 4)))); assert(board.chipWrites > 0 && !(board.chip[0x0F] & 0x80));
  board.clock = 0; wake(); assert(board.clock == at(48 + 4)); assert(light(0.15, 1));
  // A flat coin cell is not trusted.
  board.chip[0x0F] = 0x80; board.clock = 0; wake(); assert(!report()["known"].as<bool>());
  // An LED output on one of its pins: the part is never asked.
  config.outputCount = 1; config.outputs[0].enabled = true; config.outputs[0].pin = LW_CLOCK_SDA_PIN; wake(); assert(!report()["chip"].as<bool>());
  std::puts("day-behavior ok");
}
