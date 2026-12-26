#pragma once

#include <Arduino.h>
#include <WebServer.h>
#include "LightweaverTypes.h"
#include "LightweaverStorage.h"

void setupLightweaverWeb(RuntimeConfig& config, ErrorCode& errorCode, uint16_t& totalPixels, uint8_t& currentLookIndex);
void handleLightweaverWeb();

// Shared CORS origin allowlist (Studio origins + local dev). Used by both the
// Lightweaver API and the WLED-compat JSON API so the unauthenticated control
// endpoints stop echoing Access-Control-Allow-Origin: * to arbitrary sites.
bool corsOriginAllowed(const String& origin);

// What GET /api/status and GET /api/firmware-info answer, for the daily check,
// which sends both (LightweaverDailyCheck.cpp takes network names out first).
String lightweaverStatusBody();
String lightweaverFirmwareInfoBody();
// The two halves of POST /api/config, for a project the card fetched itself.
// The first says whether it would need a light check; the second saves it the
// way that route does, and the caller restarts.
bool lightweaverProjectChangesWiring(const String& json, bool& changes, String& message);
bool lightweaverSaveProjectBeforeRestart(const String& json, String& message);
