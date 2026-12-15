#include <cassert>
#include <cstdint>
#include <cstring>
#include <string>

#include "LightweaverFrameSource.h"

uint32_t hostNow = 0;
uint32_t millis() { return hostNow; }

static void reset() { frameSourceCancelStream(); hostNow = 10000; }
static void drive(FrameSource s) { assert(frameSourceClaim(s)); frameSourceMarkExternal(s); }

int main() {
  // ---- claim decisions through the real referee ----
  // HTTP then websocket Studio: immediate. And back.
  reset(); drive(FRAME_HTTP);
  hostNow += 10; assert(frameSourceClaim(FRAME_STUDIO_PHYSICAL)); frameSourceMarkExternal(FRAME_STUDIO_PHYSICAL);
  assert(frameSourceActive() == FRAME_STUDIO_PHYSICAL && frameSourceStudioStreaming());
  hostNow += 10; assert(frameSourceClaim(FRAME_HTTP)); frameSourceMarkExternal(FRAME_HTTP);
  assert(frameSourceActive() == FRAME_HTTP);
  // HTTP vs HTTP physical.
  hostNow += 10; assert(frameSourceClaim(FRAME_HTTP_PHYSICAL)); frameSourceMarkExternal(FRAME_HTTP_PHYSICAL);
  hostNow += 10; assert(frameSourceClaim(FRAME_HTTP)); frameSourceMarkExternal(FRAME_HTTP);
  // Art-Net active: Studio denied until 2 s of silence.
  reset(); drive(FRAME_ARTNET);
  hostNow += 100; assert(!frameSourceClaim(FRAME_HTTP));
  assert(!frameSourceClaim(FRAME_STUDIO_PHYSICAL));
  assert(!frameSourceClaim(FRAME_HTTP_PHYSICAL));
  assert(!frameSourceClaim(FRAME_WLED_REALTIME));
  assert(frameSourceActive() == FRAME_ARTNET && !frameSourceStudioStreaming());
  hostNow += LW_STREAM_TIMEOUT_MS; assert(frameSourceClaim(FRAME_HTTP));
  // Studio active: Art-Net and WLED realtime denied, then allowed after silence.
  reset(); drive(FRAME_STUDIO_PHYSICAL);
  hostNow += 100; assert(!frameSourceClaim(FRAME_ARTNET)); assert(!frameSourceClaim(FRAME_WLED_REALTIME));
  hostNow += LW_STREAM_TIMEOUT_MS; assert(frameSourceClaim(FRAME_ARTNET));
  // Art-Net vs WLED realtime stay locked out from each other.
  reset(); drive(FRAME_ARTNET);
  hostNow += 100; assert(!frameSourceClaim(FRAME_WLED_REALTIME));
  // The Studio status flag follows the watchdog.
  reset(); drive(FRAME_HTTP); assert(frameSourceStudioStreaming());
  hostNow += LW_STREAM_TIMEOUT_MS + 1; assert(!frameSourceStudioStreaming());

  // ---- pure policy ----
  for (uint8_t a = 0; a < 6; a++) for (uint8_t b = 1; b < 6; b++) {
    const bool bothStudio = frameSourceIsStudio(a) && frameSourceIsStudio(b);
    const bool expectLive = a == LW_SRC_INTERNAL || a == b || bothStudio;
    assert(frameSourceClaimAllowed(a, b, 0) == expectLive);
    assert(frameSourceClaimAllowed(a, b, LW_STREAM_TIMEOUT_MS - 1) == expectLive);
    assert(frameSourceClaimAllowed(a, b, LW_STREAM_TIMEOUT_MS));
  }
  // Labels.
  assert(!strcmp(frameSourceLabel(0), "internal"));
  assert(!strcmp(frameSourceLabel(1), "wled-realtime"));
  assert(!strcmp(frameSourceLabel(2), "artnet"));
  assert(!strcmp(frameSourceLabel(3), "studio"));
  assert(!strcmp(frameSourceLabel(4), "studio"));
  assert(!strcmp(frameSourceLabel(5), "studio"));
  assert(!strcmp(frameSourceLabel(99), "internal"));

  // ---- window and screen labels ----
  assert(streamLabelValid("w-1"));
  assert(streamLabelValid("Patterns screen"));
  assert(streamLabelValid(std::string(40, 'a').c_str()));
  assert(!streamLabelValid(std::string(41, 'a').c_str()));
  assert(!streamLabelValid(""));
  assert(!streamLabelValid(nullptr));
  assert(!streamLabelValid("tab\tone"));
  assert(!streamLabelValid("caf\xC3\xA9"));
  assert(!streamLabelValid("del\x7F"));
  assert(streamLabelValid("quote\"and\\slash"));

  // ---- taps on the card page versus a Studio stream ----
  auto decide = [](bool asked, bool studioDriving, bool fromStudio, bool cancelOnly, bool changesLook) {
    StreamCancelRequest r; r.cancelAsked = asked; r.studioDriving = studioDriving;
    r.fromStudio = fromStudio; r.cancelOnly = cancelOnly; r.changesLook = changesLook;
    return decideStreamCancel(r);
  };
  // Card tap carrying cancelStream during a Studio stream: kept.
  auto d = decide(true, true, false, false, true); assert(!d.honorCancel && d.streamKept);
  // Card tap without cancelStream during a Studio stream: nothing to cancel, still kept.
  d = decide(false, true, false, false, true); assert(!d.honorCancel && d.streamKept);
  // Card Cancel stream button (cancel-only): cancels.
  d = decide(true, true, false, true, false); assert(d.honorCancel && !d.streamKept);
  // Studio direct with cancelStream (and a look change): cancels.
  d = decide(true, true, true, false, true); assert(d.honorCancel && !d.streamKept);
  // Bridge-relayed Studio command is fromStudio: cancels.
  d = decide(true, true, true, true, false); assert(d.honorCancel && !d.streamKept);
  // Card tap during Art-Net / WLED realtime (studioDriving false): cancels as before.
  d = decide(true, false, false, false, true); assert(d.honorCancel && !d.streamKept);
  // No stream, no cancel: unchanged.
  d = decide(false, false, false, false, true); assert(!d.honorCancel && !d.streamKept);
  d = decide(false, false, false, true, false); assert(!d.honorCancel && !d.streamKept);
  return 0;
}
