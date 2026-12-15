#pragma once

// Pure decisions about who may drive the lights while a live stream is on.
// Header-only and free of Arduino types so the host tests compile it as is.
//
// Product rule (capability studioStreamPriority): the Studio screen in front
// always gets the lights at once, Studio outranks the card's own web page, and
// nothing a stale or refused request does may knock out the stream that is
// currently driving.

#include <cstddef>
#include <cstdint>

// Reported as capabilities.studioStreamPriority: a card with the rules in this
// file (Studio streams take over from each other at once, a refused request
// never stops a stream, a tap on the card page keeps a Studio stream). Studio
// uses it to tell such a card from an older one.
constexpr uint8_t LW_STUDIO_STREAM_PRIORITY_VERSION = 1;

// Source ids. Must match enum FrameSource in LightweaverFrameSource.h, which
// static_asserts every value.
constexpr uint8_t LW_SRC_INTERNAL = 0;
constexpr uint8_t LW_SRC_WLED_REALTIME = 1;
constexpr uint8_t LW_SRC_ARTNET = 2;
constexpr uint8_t LW_SRC_HTTP = 3;
constexpr uint8_t LW_SRC_STUDIO_PHYSICAL = 4;
constexpr uint8_t LW_SRC_HTTP_PHYSICAL = 5;

// An external source is "streaming" while it delivered a frame this recently.
constexpr uint32_t LW_STREAM_TIMEOUT_MS = 2000;

// The three sources Studio itself uses: the HTTP lease stream (logical and
// physical order) and the physical-order websocket frames.
constexpr bool frameSourceIsStudio(uint8_t source) {
  return source == LW_SRC_HTTP || source == LW_SRC_HTTP_PHYSICAL ||
         source == LW_SRC_STUDIO_PHYSICAL;
}

// May `requested` write the canvas now, given who last drove it and how long
// ago? The first external claimant holds the canvas until it goes quiet for
// LW_STREAM_TIMEOUT_MS, except that Studio's own stream kinds take it from each
// other at once (newest claimant wins): a Studio window that switches between
// the HTTP and websocket paths must not lose the lights for two seconds.
// Art-Net and WLED realtime stay locked out from Studio and from each other.
constexpr bool frameSourceClaimAllowed(uint8_t active, uint8_t requested,
                                       uint32_t sinceLastFrameMs) {
  if (active == LW_SRC_INTERNAL || active == requested) return true;
  if (sinceLastFrameMs >= LW_STREAM_TIMEOUT_MS) return true;
  return frameSourceIsStudio(active) && frameSourceIsStudio(requested);
}

// The word the status reports for a source. "internal" is also what an
// unknown value reads as. Every Studio stream reads "studio"; the exact
// kind is not something a card page or an installer needs to see.
constexpr const char* frameSourceLabel(uint8_t source) {
  return source == LW_SRC_WLED_REALTIME ? "wled-realtime"
       : source == LW_SRC_ARTNET ? "artnet"
       : frameSourceIsStudio(source) ? "studio"
       : "internal";
}

// ---- Who is driving: window and screen labels ----

constexpr size_t LW_STREAM_LABEL_MAX_BYTES = 40;

// A window id or screen name sent with a lease: 1..40 bytes of printable ASCII
// (0x20 to 0x7E). Anything else is treated as absent, never as an error, so an
// older or odd client keeps streaming.
inline bool streamLabelValid(const char* text) {
  if (!text) return false;
  size_t length = 0;
  for (; text[length]; length++) {
    if (length >= LW_STREAM_LABEL_MAX_BYTES) return false;
    const unsigned char c = static_cast<unsigned char>(text[length]);
    if (c < 0x20 || c > 0x7E) return false;
  }
  return length > 0;
}

// ---- A tap on the card's own page versus a Studio stream ----

struct StreamCancelRequest {
  bool cancelAsked = false;      // body carries cancelStream:true
  bool studioDriving = false;    // a Studio source is streaming now
  bool fromStudio = false;       // direct Studio origin, or the page's Studio bridge
  bool cancelOnly = false;       // no look or output change rides with it
  bool changesLook = false;      // the request selects or tunes a look
};

struct StreamCancelDecision {
  bool honorCancel = false;  // the stream is cancelled (when one is running)
  bool streamKept = false;   // a request from the card's page left a Studio stream on
};

// While a Studio source drives, a cancel is honoured only when Studio asked or
// when it is a deliberate cancel-only request (the page's own Cancel stream
// button). A look tap from the card's page still applies its look, so that is
// what the card returns to when Studio lets go, but it leaves the stream
// alone. Art-Net and WLED realtime keep the older rule: a tap cancels them.
constexpr StreamCancelDecision decideStreamCancel(const StreamCancelRequest& request) {
  StreamCancelDecision decision;
  decision.honorCancel = request.cancelAsked &&
      (!request.studioDriving || request.fromStudio || request.cancelOnly);
  decision.streamKept = request.studioDriving && !request.fromStudio &&
      !decision.honorCancel && (request.cancelAsked || request.changesLook);
  return decision;
}
