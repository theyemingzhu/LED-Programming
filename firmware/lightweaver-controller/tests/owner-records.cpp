#include <cassert>
#include <cstdio>
#include <cstring>
#include "LightweaverOwnerRecords.h"
using namespace lightweaver;

static const char* kOld[] = {"ocean", "fire", "snow"};
static const char* kNew[] = {"snow", "dawn", "ocean"};
static int newIndex(const char* id) {
  for (int i = 0; i < 3; i++) if (!strcmp(kNew[i], id)) return i;
  return -1;
}
static const char* oldId(uint8_t i) { return i < 3 ? kOld[i] : nullptr; }
static bool move(JsonDocument& doc, OwnerRecord kind) {
  return ownerRecordMoveTo(doc, kind, "old", "new", "id2", newIndex, oldId);
}

int main() {
  JsonDocument doc;
  deserializeJson(doc, R"({"configDigest":"old","installId":"id1","generation":4,"playlist":{"enabled":true,"fadeMs":900,"entries":[{"patternId":"fire","dwellSeconds":9},{"patternId":"ocean","dwellSeconds":60},{"patternId":"fire","dwellSeconds":9}]}})");
  assert(move(doc, OwnerRecord::Playlist));
  assert(doc["configDigest"] == "new" && doc["installId"] == "id2" && doc["generation"] == 4);
  assert(doc["playlist"]["entries"].size() == 1 && doc["playlist"]["entries"][0]["patternId"] == "ocean" &&
         doc["playlist"]["entries"][0]["dwellSeconds"] == 60 && doc["playlist"]["enabled"] == true);

  deserializeJson(doc, R"({"configDigest":"old","entries":[["snow",{"speed":0.5}],["fire",{"speed":2}]]})");
  assert(move(doc, OwnerRecord::Patterns));
  assert(doc["entries"].size() == 1 && doc["entries"][0][0] == "snow" && doc["entries"][0][1]["speed"] == 0.5);

  // Tuning is stored by place: ocean was 0 and is 2 now, snow was 2 and is 0.
  deserializeJson(doc, R"({"configDigest":"old","entries":[[0,3,1,0.5,10],[1,1,1,1,0],[2,1,0.8,1,0],[9,1,1,1,0]]})");
  assert(move(doc, OwnerRecord::Tuning));
  assert(doc["entries"].size() == 2 && doc["entries"][0][0] == 2 && doc["entries"][0][1] == 3 && doc["entries"][1][0] == 0);

  // Nothing left, a record of another project, and a broken one are let go.
  deserializeJson(doc, R"({"configDigest":"old","playlist":{"entries":[{"patternId":"fire"}]}})");
  assert(!move(doc, OwnerRecord::Playlist));
  deserializeJson(doc, R"({"configDigest":"other","entries":[["snow",{}]]})");
  assert(!move(doc, OwnerRecord::Patterns));
  deserializeJson(doc, R"({"configDigest":"old","entries":7})");
  assert(!move(doc, OwnerRecord::Tuning));
  puts("owner records move along with a project brought in at night");
}
