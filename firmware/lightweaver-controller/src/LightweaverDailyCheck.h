#pragma once

#include <Arduino.h>
#include <ArduinoJson.h>

// The daily check (docs/card-daily-check.md, section 3): once a day the card
// asks led.mandalacodes.com whether its maker changed something, and takes the
// change in by itself. Off until Studio gives the card a token.
//
//   LightweaverDailyCheckPolicy.h    when, how often, what a valid offer is
//   LightweaverDailyCheckJson.h      the question and the answer
//   LightweaverDailyCheckHttp.h      reading a web answer
//   LightweaverDailyCheckStaging.h   the place an offer waits in
//   LightweaverDailyCheckEngine.h    the steps, one small one for each loop
//   LightweaverDailyCheck.cpp        the network task, flash and the card itself

enum class LightweaverDailyCheckLink : uint8_t { Saved, BadToken, NotStored };

// Once for each pass of the loop, from handleLightweaverWeb(). The first call
// reads what storage holds.
void handleLightweaverDailyCheck();
// `on` false turns it off and forgets the token.
LightweaverDailyCheckLink lightweaverDailyCheckSetToken(const char* token, bool on, String& message);
// capabilities.dailyCheck, and with `withState` the dailyCheck block of
// /api/status. Never the token.
void lightweaverDailyCheckReport(JsonObject doc, bool withState);
// Somebody touched a control or changed something: no switch for ten minutes.
void lightweaverDailyCheckPersonUsedPiece();
// A person's own update starts: let go of the other slot, at once.
void lightweaverDailyCheckPersonTakesOver();
