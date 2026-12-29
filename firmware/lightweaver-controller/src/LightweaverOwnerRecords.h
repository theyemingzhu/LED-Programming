#pragma once

// What the people who live with a piece saved on the card itself: their
// playlist, their pattern controls and their look tuning. Each is stored for one
// exact project, so an ordinary save drops them: somebody is there to set them
// again. A project the daily check brings in arrives with nobody there, so these
// move along to it, minus what names a look the new project does not have.
// ArduinoJson only, so tests/owner-records.cpp runs it on a host.

#include <ArduinoJson.h>

namespace lightweaver {

enum class OwnerRecord : uint8_t { Playlist, Patterns, Tuning };

// `newIndex(id)` answers the look's place in the new project, or -1.
// `oldId(index)` answers the id of a look of the project it was saved for, or null.
// False when nothing is left to keep, or the record is not one for `oldDigest`.
template <typename NewIndex, typename OldId>
bool ownerRecordMoveTo(JsonDocument& doc, OwnerRecord kind, const char* oldDigest, const char* newDigest,
                       const char* installId, NewIndex newIndex, OldId oldId) {
  if (!oldDigest || !*oldDigest || doc["configDigest"] != oldDigest) return false;
  JsonArray entries = kind == OwnerRecord::Playlist ? doc["playlist"]["entries"].as<JsonArray>()
                                                    : doc["entries"].as<JsonArray>();
  if (entries.isNull()) return false;
  for (size_t i = entries.size(); i-- > 0;) {
    const char* id = nullptr;
    if (kind == OwnerRecord::Playlist) id = entries[i]["patternId"].as<const char*>();
    else if (kind == OwnerRecord::Patterns) id = entries[i][0].as<const char*>();
    else if (entries[i][0].is<uint8_t>()) id = oldId(entries[i][0].as<uint8_t>());
    const int index = id ? newIndex(id) : -1;
    if (index < 0) entries.remove(i);
    else if (kind == OwnerRecord::Tuning) entries[i][0] = index;
  }
  if (!entries.size()) return false;
  doc["configDigest"] = newDigest;
  doc["installId"] = installId;
  return true;
}

}  // namespace lightweaver
