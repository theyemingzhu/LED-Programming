#pragma once
#include <cstring>
inline bool clientHttpRouteAllowed(const char* method, const char* uri) {
  // The phone player may write a project: POST /api/config and its preflight, never a read.
  if (!strcmp(uri, "/api/config")) return !strcmp(method, "POST") || !strcmp(method, "OPTIONS");
  if (!strcmp(method, "OPTIONS")) return clientHttpRouteAllowed("GET", uri) || clientHttpRouteAllowed("POST", uri);
  // Sound levels are three bytes kept for 300 ms and never stored, so the phone page may send them.
  if (!strcmp(method, "POST")) return !strcmp(uri, "/api/sound/levels") || !strcmp(uri, "/api/control") || !strcmp(uri, "/api/client-playlist") || !strcmp(uri, "/api/client-pattern");
  return !strcmp(method, "GET") && (!strcmp(uri, "/api/status") || !strcmp(uri, "/api/patterns") ||
      !strcmp(uri, "/api/zones") || !strcmp(uri, "/api/firmware-info") || !strcmp(uri, "/api/client-playlist") || !strcmp(uri, "/api/client-pattern"));
}
