#pragma once

// The two JSON messages of the daily check (docs/card-daily-check.md, section
// 3). Templated or plain ArduinoJson only, so tests/daily-check-json.cpp runs
// them on a host.

#include <ArduinoJson.h>
#include <cstring>

#include "LightweaverDailyCheckPolicy.h"

namespace lightweaver {

// Names that say something about the home the piece hangs in, or that open
// something. They are removed at every depth before anything leaves the card.
inline void dailyCheckRemovePrivate(JsonVariant value, uint8_t depth = 0) {
  if (depth > 12) return;
  if (value.is<JsonObject>()) {
    JsonObject object = value.as<JsonObject>();
    for (const char* key : {"wifi", "ssid", "bssid", "password", "ip", "stationIp", "gateway", "dns",
                            "mac", "host", "hostname", "origin", "networkIdentity", "rssi", "token",
                            "capability", "ownerSessionId", "streamWindow", "streamScreen",
                            "savedPasswordAvailable"}) {
      object.remove(key);
    }
    for (JsonPair pair : object) dailyCheckRemovePrivate(pair.value(), static_cast<uint8_t>(depth + 1));
  } else if (value.is<JsonArray>()) {
    for (JsonVariant item : value.as<JsonArray>()) {
      dailyCheckRemovePrivate(item, static_cast<uint8_t>(depth + 1));
    }
  }
}

// `ask` arrives holding "info" and "status", the card's own two answers.
// False when even the short form is larger than the contract allows.
inline bool dailyCheckFinishAsk(JsonDocument& ask, const char* cardId, const char* staged,
                                const DailyCheckRecord& record) {
  dailyCheckRemovePrivate(ask["info"].as<JsonVariant>());
  dailyCheckRemovePrivate(ask["status"].as<JsonVariant>());
  ask["v"] = 1;
  ask["cardId"] = cardId;
  ask["staged"] = staged ? staged : "";
  if (dailyCheckToTell(record)) {
    JsonObject last = ask["last"].to<JsonObject>();
    last["offer"] = record.offer;
    last["result"] = dailyCheckResultName(record.result);
    last["reason"] = record.reason;
  } else {
    ask["last"] = nullptr;
  }
  // Both answers carry these long tables; the website needs neither to decide.
  for (const char* key : {"kaleidoscopeMappings", "recipeCapabilities", "crash", "lastCrash"}) {
    for (const char* part : {"status", "info"}) {
      if (measureJson(ask) <= kDailyCheckAskMaxBytes) break;
      ask[part].as<JsonObject>().remove(key);
    }
  }
  return !ask.overflowed() && measureJson(ask) <= kDailyCheckAskMaxBytes;
}

inline bool dailyCheckReadItem(JsonVariantConst source, DailyCheckItem& item, uint32_t maxBytes) {
  const char* url = source["url"] | "";
  const char* sha = source["sha256"] | "";
  const uint32_t bytes = source["bytes"] | 0U;
  if (!dailyCheckPath(url, kDailyCheckOfferPrefix) || !dailyCheckHex(sha, 64) || !bytes ||
      bytes > maxBytes) return false;
  dailyCheckText(item.url, sizeof(item.url), url);
  dailyCheckText(item.sha256, sizeof(item.sha256), sha);
  item.bytes = bytes;
  return true;
}

// answer.valid is false for anything that is not an answer at all. An offer the
// card cannot take is a valid answer with offerValid false and a sentence.
inline void dailyCheckReadAnswer(const uint8_t* bytes, size_t length, ArduinoJson::Allocator* allocator,
                                 DailyCheckAnswer& answer) {
  std::memset(&answer, 0, sizeof(answer));
  if (!bytes || !length || length > kDailyCheckAnswerMaxBytes) return;
  JsonDocument doc(allocator);
  if (deserializeJson(doc, reinterpret_cast<const char*>(bytes), length) || !doc.is<JsonObject>() ||
      (doc["v"] | 0) != 1 || !doc["nextInS"].is<double>()) return;
  answer.nextInS = dailyCheckClampNextS(doc["nextInS"].as<double>());

  if (!doc["switchInS"].isNull()) {
    if (!doc["switchInS"].is<double>()) return;
    const double seconds = doc["switchInS"].as<double>();
    if (!(seconds >= 0) || seconds > kDailyCheckMaxNextS) return;
    answer.hasSwitch = true;
    answer.switchInS = static_cast<uint32_t>(seconds);
  }
  answer.valid = true;
  JsonVariantConst source = doc["offer"];
  if (source.isNull()) return;

  const char* id = source["id"] | "";
  if (!source.is<JsonObjectConst>() || !dailyCheckOfferId(id)) {
    answer.valid = false;
    return;
  }
  DailyCheckOffer& offer = answer.offer;
  answer.hasOffer = true;
  dailyCheckText(offer.id, sizeof(offer.id), id);
  const auto problem = [&](const char* text) {
    dailyCheckText(answer.offerProblem, sizeof(answer.offerProblem), text);
  };
  const char* kind = source["kind"] | "";
  if (std::strcmp(kind, "software") == 0) {
    offer.kind = static_cast<uint8_t>(DailyCheckKind::Software);
    offer.build = source["software"]["build"] | 0U;
    dailyCheckText(offer.version, sizeof(offer.version), source["software"]["version"] | "");
    if (!offer.build || std::strcmp(source["software"]["manifestUrl"] | "", kDailyCheckManifestPath) != 0)
      return problem("the software offer is not complete");
    answer.offerValid = true;
    return;
  }
  if (std::strcmp(kind, "project") != 0) return problem("this card does not know this kind of offer");
  offer.kind = static_cast<uint8_t>(DailyCheckKind::Project);
  if (!dailyCheckReadItem(source["config"], offer.config, kDailyCheckConfigMaxBytes))
    return problem("the project in the offer is not complete");
  JsonVariantConst files = source["files"];
  if (!files.isNull() && !files.is<JsonArrayConst>()) return problem("the files in the offer are not a list");
  for (JsonVariantConst file : files.as<JsonArrayConst>()) {
    if (offer.fileCount >= kDailyCheckMaxFiles) return problem("the offer has too many files");
    DailyCheckItem& item = offer.files[offer.fileCount];
    if (!dailyCheckReadItem(file, item, kDailyCheckFileMaxBytes)) return problem("a file in the offer is not complete");
    // Only position tables: a recording never comes this way.
    char path[96];
    snprintf(path, sizeof(path), "/positions/%s.lwpos", item.sha256);
    if (std::strcmp(file["file"] | "", path) != 0 || std::strcmp(file["kind"] | "", "positions") != 0)
      return problem("the offer has a file this card does not take");
    dailyCheckText(item.file, sizeof(item.file), path);
    offer.fileCount++;
  }
  answer.offerValid = true;
}

}  // namespace lightweaver
