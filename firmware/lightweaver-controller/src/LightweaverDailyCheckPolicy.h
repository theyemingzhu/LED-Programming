#pragma once

// The daily check, the part that is only numbers and text: when the card may
// ask, what it remembers across a restart, and what a valid offer looks like.
// Contract: docs/card-daily-check.md, section 3. No Arduino here, so
// tests/daily-check.cpp runs exactly this code on a host.

#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstring>

namespace lightweaver {

static constexpr uint8_t kDailyCheckVersion = 1;   // capabilities.dailyCheck
static constexpr const char* kDailyCheckHost = "led.mandalacodes.com";
static constexpr const char* kDailyCheckAskPath = "/api/piece/check";
static constexpr const char* kDailyCheckOfferPrefix = "/api/piece/offer/";
static constexpr const char* kDailyCheckManifestPath = "/firmware/release-manifest.json";

static constexpr uint32_t kDailyCheckFirstMs = 3UL * 60UL * 1000UL;
static constexpr uint32_t kDailyCheckNewLinkMs = 20UL * 1000UL;
static constexpr uint32_t kDailyCheckNoAnswerS = 6UL * 3600UL;
static constexpr uint32_t kDailyCheckSoonS = 600;        // something is staged or half fetched
static constexpr uint32_t kDailyCheckReportS = 300;      // a refusal is told soon
static constexpr uint32_t kDailyCheckStagedMs = 5000;    // "it is here": ask again
static constexpr uint32_t kDailyCheckMinNextS = 300;
static constexpr uint32_t kDailyCheckMaxNextS = 90000;
static constexpr uint32_t kDailyCheckWindowS = 24UL * 3600UL;
static constexpr uint8_t kDailyCheckMaxPerWindow = 6;
static constexpr uint8_t kDailyCheckMaxInstallPerWindow = 24;
static constexpr uint8_t kDailyCheckStageTries = 3;
static constexpr uint32_t kDailyCheckQuietMs = 10UL * 60UL * 1000UL;
static constexpr uint32_t kDailyCheckQuietMaxMs = 60UL * 60UL * 1000UL;
static constexpr uint32_t kDailyCheckYieldMs = 10UL * 60UL * 1000UL;
static constexpr uint32_t kDailyCheckProveMs = 2UL * 60UL * 1000UL;

static constexpr size_t kDailyCheckAskMaxBytes = 32768;
static constexpr size_t kDailyCheckAnswerMaxBytes = 8192;
static constexpr size_t kDailyCheckConfigMaxBytes = 65536;
static constexpr size_t kDailyCheckFileMaxBytes = 65568;    // a position table for 16,384 lights
static constexpr uint8_t kDailyCheckMaxFiles = 4;
static constexpr size_t kDailyCheckTokenChars = 43;      // 32 bytes, base64url

// millis() wraps after 49.7 days. Every wait here is at most 25 hours.
inline bool dailyCheckReached(uint32_t nowMs, uint32_t atMs) {
  return static_cast<int32_t>(nowMs - atMs) >= 0;
}

inline uint32_t dailyCheckClampNextS(double seconds) {
  if (!(seconds >= kDailyCheckMinNextS)) return kDailyCheckMinNextS;
  if (seconds > kDailyCheckMaxNextS) return kDailyCheckMaxNextS;
  return static_cast<uint32_t>(seconds);
}

// One line of printable ASCII: it goes into JSON, a log and a sentence.
inline void dailyCheckText(char* out, size_t capacity, const char* text) {
  size_t used = 0;
  bool space = false;
  for (; text && *text && used + 1 < capacity; text++) {
    const unsigned char c = static_cast<unsigned char>(*text);
    if (c <= 32 || c >= 127) { space = used > 0; continue; }
    if (space && used + 2 < capacity) out[used++] = ' ';
    space = false;
    out[used++] = static_cast<char>(c);
  }
  for (; used < capacity; used++) out[used] = 0;
}

inline bool dailyCheckHex(const char* text, size_t length) {
  size_t index = 0;
  for (; text && text[index]; index++) {
    const char c = text[index];
    if (index >= length || !((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) return false;
  }
  return index == length;
}

inline bool dailyCheckWordChar(char c) {
  return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') ||
      c == '-' || c == '_';
}

inline bool dailyCheckToken(const char* text) {
  size_t length = 0;
  for (; text && text[length]; length++) {
    if (length >= kDailyCheckTokenChars || !dailyCheckWordChar(text[length])) return false;
  }
  return length == kDailyCheckTokenChars;
}

inline bool dailyCheckOfferId(const char* text) {
  size_t length = 0;
  for (; text && text[length]; length++) {
    const char c = text[length];
    if (length >= 40 || !(dailyCheckWordChar(c) || c == '.' || c == ':')) return false;
  }
  return length > 0;
}

// A plain path on the one website: no host, no query, no "..", no "//".
inline bool dailyCheckPath(const char* path, const char* prefix) {
  if (!path || std::strncmp(path, prefix, std::strlen(prefix)) != 0) return false;
  size_t length = 0;
  for (; path[length]; length++) {
    const char c = path[length];
    if (length >= 159 || !(dailyCheckWordChar(c) || c == '.' || c == ':' || c == '%' || c == '/')) return false;
    if (c == '/' && path[length + 1] == '/') return false;
    if (c == '.' && path[length + 1] == '.') return false;
  }
  return length > std::strlen(prefix);
}

// ---- What is offered -------------------------------------------------------

enum class DailyCheckKind : uint8_t { None = 0, Project = 1, Software = 2 };

struct DailyCheckItem {
  char url[160];
  char sha256[65];
  char file[96];        // where it belongs on the card; empty for the project itself
  uint32_t bytes;
};

// Plain bytes on purpose: the staging place keeps this struct as its marker.
struct DailyCheckOffer {
  char id[41];
  uint8_t kind;
  uint8_t fileCount;
  uint8_t reserved;
  DailyCheckItem config;
  DailyCheckItem files[kDailyCheckMaxFiles];
  uint32_t build;                 // software: the build number the owner chose
  char buildId[41];               // software: filled in from the signed release
  char version[21];
};

inline void dailyCheckClear(DailyCheckOffer& offer) { std::memset(&offer, 0, sizeof(offer)); }
inline DailyCheckKind dailyCheckKind(const DailyCheckOffer& offer) {
  return static_cast<DailyCheckKind>(offer.kind);
}

struct DailyCheckAnswer {
  bool valid;
  uint32_t nextInS;
  bool hasOffer;
  bool offerValid;       // false: it has an id, but the card cannot take it
  bool hasSwitch;
  uint32_t switchInS;
  char offerProblem[97];
  DailyCheckOffer offer;
};

// ---- What survives a restart ------------------------------------------------

enum class DailyCheckResult : uint8_t {
  None = 0,
  Installed,
  Refused,
  Failed,
  Returned,
  // Not reported yet:
  Switching,    // the switch was started; the next start says how it went
  Proving,      // the new project runs and has two minutes to show it holds
};

inline const char* dailyCheckResultName(uint8_t result) {
  switch (static_cast<DailyCheckResult>(result)) {
    case DailyCheckResult::Installed: return "installed";
    case DailyCheckResult::Refused: return "refused";
    case DailyCheckResult::Failed: return "failed";
    case DailyCheckResult::Returned: return "returned";
    default: return "";
  }
}

static constexpr uint32_t kDailyCheckRecordMagic = 0x4C574331U;  // "LWC1"

// One NVS blob. Written when a check begins, so a card that restarts in the
// middle of one has still counted it, and after an answer only when something
// in it changed: about two writes on an ordinary day.
struct DailyCheckRecord {
  uint32_t magic;
  uint32_t windowElapsedS;   // how much of the 24 hours is known to be over
  uint32_t windowEpoch;      // when the window began, from the website's clock; 0 = not known
  uint8_t checks;            // ordinary asks in this window
  uint8_t installChecks;     // extra asks while something is being installed
  uint8_t result;            // DailyCheckResult
  uint8_t resultKind;        // DailyCheckKind
  uint8_t told;              // the website has heard this result
  uint8_t reserved[3];
  char offer[41];
  char build[41];            // software: the build the card switched to
  char reason[97];
};

inline void dailyCheckClear(DailyCheckRecord& record) {
  std::memset(&record, 0, sizeof(record));
  record.magic = kDailyCheckRecordMagic;
}

inline bool dailyCheckReadable(const DailyCheckRecord& record) {
  return record.magic == kDailyCheckRecordMagic &&
      record.offer[sizeof(record.offer) - 1] == 0 && record.build[sizeof(record.build) - 1] == 0 &&
      record.reason[sizeof(record.reason) - 1] == 0;
}

inline bool dailyCheckToTell(const DailyCheckRecord& record) {
  return !record.told && *dailyCheckResultName(record.result) && record.offer[0];
}

inline void dailyCheckNote(DailyCheckRecord& record, const DailyCheckOffer& offer,
                           DailyCheckResult result, const char* reason) {
  dailyCheckText(record.offer, sizeof(record.offer), offer.id);
  dailyCheckText(record.build, sizeof(record.build), offer.buildId);
  dailyCheckText(record.reason, sizeof(record.reason), reason);
  record.result = static_cast<uint8_t>(result);
  record.resultKind = offer.kind;
  record.told = 0;
}

// May the card ask now? Counts the ask when it may. `sinceSavedS` is how long
// the card has been running since the record was last written; a restart loses
// what was not written, which only ever makes the card ask less.
inline bool dailyCheckAdmit(DailyCheckRecord& record, uint32_t sinceSavedS, bool installing,
                            uint32_t& waitS) {
  const uint32_t elapsed = record.windowElapsedS + sinceSavedS;
  if (elapsed >= kDailyCheckWindowS) {
    record.checks = record.installChecks = 0;
    record.windowElapsedS = record.windowEpoch = 0;
  } else {
    record.windowElapsedS = elapsed;
  }
  waitS = 0;
  if (installing && record.installChecks < kDailyCheckMaxInstallPerWindow) {
    record.installChecks++;
    return true;
  }
  if (!installing && record.checks < kDailyCheckMaxPerWindow) {
    record.checks++;
    return true;
  }
  waitS = kDailyCheckWindowS - record.windowElapsedS;
  return false;
}

// The website's own clock, read from the Date header of a checked connection.
// It is what tells a card that was unplugged all day that the day is over.
// True when the record changed.
inline bool dailyCheckNoteEpoch(DailyCheckRecord& record, uint32_t epoch, bool installing) {
  if (epoch < 1767225600U) return false;  // before 2026: not a clock
  if (!record.windowEpoch) {
    record.windowEpoch = epoch - record.windowElapsedS;
    return true;
  }
  if (epoch < record.windowEpoch) return false;
  const uint32_t real = epoch - record.windowEpoch;
  if (real >= kDailyCheckWindowS) {
    record.checks = installing ? 0 : 1;
    record.installChecks = installing ? 1 : 0;
    record.windowElapsedS = 0;
    record.windowEpoch = epoch;
    return true;
  }
  if (real > record.windowElapsedS + 60) {
    record.windowElapsedS = real;
    return true;
  }
  return false;
}

// Someone used the piece: wait until ten quiet minutes, but not for ever.
inline bool dailyCheckHoldForPerson(uint32_t nowMs, uint32_t switchAtMs, bool everUsed,
                                    uint32_t lastUsedMs) {
  return everUsed && nowMs - lastUsedMs < kDailyCheckQuietMs &&
      nowMs - switchAtMs < kDailyCheckQuietMaxMs;
}

}  // namespace lightweaver
