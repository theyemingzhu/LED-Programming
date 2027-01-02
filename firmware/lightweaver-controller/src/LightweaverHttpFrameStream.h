#pragma once

#include <Arduino.h>

class WebServer;
struct LightweaverOwnerBinding;

// How long a Live stream holds the card without a frame. A busy card (a slow
// status reply, a Wi-Fi hiccup) can delay frames by a few seconds; 1.5 s let
// the lease lapse and the lights fell back to the card's own look mid-design.
// Six seconds rides through that, and a closed tab still lets go soon after.
static constexpr uint32_t LW_HTTP_STREAM_LEASE_TTL_MS = 6000;
static constexpr size_t LW_HTTP_STREAM_MAX_BODY_BYTES = 4096;
static constexpr size_t LW_HTTP_STREAM_MAX_PIXELS_PER_CHUNK = 320;
// RGB is three bytes per pixel and exactly four base64 characters. Leave
// room for the owner, lease and command fields in the same 4096-byte POST.
static constexpr size_t LW_HTTP_STREAM_MAX_RGB_BASE64_PIXELS = 640;
static_assert(LW_HTTP_STREAM_MAX_RGB_BASE64_PIXELS * 4 + 1536 <= LW_HTTP_STREAM_MAX_BODY_BYTES,
              "Packed frames must fit the bounded HTTP request");

struct LightweaverHttpStreamBinding {
  String cardId;
  String bootId;
  String ownerSessionId;
  uint32_t operationGeneration = 0;
  String host;
  String origin;
  String networkIdentity;
};

void registerLightweaverHttpFrameStream(WebServer& server);
void handleLightweaverHttpFrameStream();
bool lightweaverHttpFrameStreamActive();
// Read-only. A save must never steal the canvas or end someone else's lease.
bool lightweaverHttpFrameStreamMatches(const LightweaverOwnerBinding& owner);
void stopLightweaverHttpFrameStream();
// Who holds the lease, as the window sent it with the lease request: an opaque
// window id and the Studio screen name (each at most 40 printable ASCII bytes).
// Empty when there is no lease or the window sent none.
const String& lightweaverHttpStreamWindow();
const String& lightweaverHttpStreamScreen();
