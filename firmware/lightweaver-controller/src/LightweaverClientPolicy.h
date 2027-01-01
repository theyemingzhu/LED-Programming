#pragma once
#include <cstring>
// The phone player's page origin. Exact, never a suffix.
inline bool clientStreamOriginAllowed(const char* origin) {
  return origin && !strcmp(origin, "https://light.mandalacodes.com");
}
// Play with light: the player asks for the owner permission and then holds the
// frame stream. Same guards as Studio (exact card, boot, session, lease, 6 s
// expiry); only the page origin is new.
inline bool clientStreamRouteAllowed(const char* uri) {
  return !strcmp(uri, "/api/owner/capability") || !strcmp(uri, "/api/stream/lease") ||
      !strcmp(uri, "/api/stream/frame") || !strcmp(uri, "/api/stream/stop");
}
inline bool clientHttpRouteAllowed(const char* method, const char* uri) {
  // A player can claim a free card, renew and release it. The bounded
  // controller handler also checks the action before issuing a lease.
  if (!strcmp(uri, "/api/controller")) return !strcmp(method, "POST") || !strcmp(method, "OPTIONS");
  // The phone player may write a project: POST /api/config and its preflight, never a read.
  if (!strcmp(uri, "/api/config")) return !strcmp(method, "POST") || !strcmp(method, "OPTIONS");
  if (!strcmp(method, "OPTIONS")) return clientHttpRouteAllowed("GET", uri) || clientHttpRouteAllowed("POST", uri);
  // The day (docs/day-light.md): a phone hands the time, and may set the day.
  if (!strcmp(uri, "/api/day")) return !strcmp(method, "GET") || !strcmp(method, "POST");
  // Sound levels are three bytes kept for 300 ms and never stored, so the phone page may send them.
  if (!strcmp(method, "POST")) return !strcmp(uri, "/api/sound/levels") || !strcmp(uri, "/api/control") || !strcmp(uri, "/api/client-playlist") || !strcmp(uri, "/api/client-pattern") || clientStreamRouteAllowed(uri);
  return !strcmp(method, "GET") && (!strcmp(uri, "/api/status") || !strcmp(uri, "/api/patterns") ||
      !strcmp(uri, "/api/zones") || !strcmp(uri, "/api/firmware-info") || !strcmp(uri, "/api/client-playlist") || !strcmp(uri, "/api/client-pattern"));
}
