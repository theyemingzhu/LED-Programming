#pragma once
// The card follows the day by itself: its clock, the day an owner set, and what
// that makes of the light right now. docs/day-light.md
#include <Arduino.h>
#include <ArduinoJson.h>

#include "LightweaverTypes.h"

// The optional clock part (DS3231, 3.3 V). These two pins are free on the card:
// no LED output, control, SD or microphone uses them.
constexpr uint8_t LW_CLOCK_SDA_PIN = 1;
constexpr uint8_t LW_CLOCK_SCL_PIN = 14;

void lightweaverDayBegin(const RuntimeConfig& config);
void lightweaverDayTick(uint32_t nowMs);
/** Share of the owner's brightness, 0..1. Only ever lowers. */
float lightweaverDayLevel();
/** How far the colors go to ember, 0..256. */
uint16_t lightweaverDayEmberWeight();
/** A person changed the light by hand: leave it so until the next part of the day. */
void lightweaverDayHold();
/** Adds capabilities.dayLight and `day` to a status document. */
void lightweaverDayReport(JsonDocument& doc);
/** GET /api/day: the day as it is set, and the report. */
void lightweaverDayRead(JsonDocument& out);
/** POST /api/day, any of { time, day, on, previewAt, follow }. Nothing changes unless all of it fits. */
bool lightweaverDayWrite(JsonObjectConst body, String& message);
