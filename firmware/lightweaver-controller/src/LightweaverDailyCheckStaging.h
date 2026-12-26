#pragma once

// The staging place: where an offer waits, whole and checked, until the card
// switches to it. A directory on the built-in filesystem:
//
//   /lw-check/config     the project (or, for card software, the signed ticket)
//   /lw-check/file0..3   its other files (or the ticket's signature)
//   /lw-check/previous   the project the card played before, until the new one
//                        has run for two minutes
//   /lw-check/marker     written last, by rename: the offer and a hash over it
//
// Without a readable marker the place holds nothing: a card that lost power
// half way finds rubbish, throws it away and fetches again. Every file is read
// back and hashed after it is written, and again before a switch.
//
// Templated on the filesystem and the hash so tests/daily-check.cpp runs this
// code on a model filesystem that can lose power at any write.
//
// Hash: init(); update(const uint8_t*, size_t); hex(char out[65]).

#include <cstddef>
#include <cstdint>
#include <cstring>

#include "LightweaverDailyCheckPolicy.h"

namespace lightweaver {

constexpr const char* DAILY_CHECK_DIR = "/lw-check";
constexpr const char* DAILY_CHECK_PREVIOUS = "/lw-check/previous";
constexpr const char* DAILY_CHECK_MARKER = "/lw-check/marker";
constexpr const char* DAILY_CHECK_MARKER_TEMP = "/lw-check/marker.tmp";
constexpr const char* DAILY_CHECK_TABLE_TEMP = "/lw-check/table.tmp";  // a position table on its way to /positions
constexpr size_t DAILY_CHECK_STEP_BYTES = 4096;  // one flash block for each turn of the loop

inline const char* dailyCheckItemPath(uint8_t item) {
  switch (item) {
    case 0: return "/lw-check/config";
    case 1: return "/lw-check/file0";
    case 2: return "/lw-check/file1";
    case 3: return "/lw-check/file2";
    default: return "/lw-check/file3";
  }
}

inline const DailyCheckItem& dailyCheckItem(const DailyCheckOffer& offer, uint8_t item) {
  return item == 0 ? offer.config : offer.files[item - 1];
}

enum class DailyCheckStep : uint8_t { More, Done, Failed };

template <class Fs, class Hash>
class DailyCheckStaging {
 public:
  explicit DailyCheckStaging(Fs& fs) : fs_(fs) {}

  // Everything but `previous`, the marker first: a power cut in between leaves
  // files nobody trusts.
  bool clear() {
    bool ok = remove(DAILY_CHECK_MARKER);
    ok = remove(DAILY_CHECK_MARKER_TEMP) && ok;
    ok = remove(DAILY_CHECK_TABLE_TEMP) && ok;
    for (uint8_t item = 0; item <= kDailyCheckMaxFiles; item++) ok = remove(dailyCheckItemPath(item)) && ok;
    return ok;
  }
  bool clearPrevious() { return remove(DAILY_CHECK_PREVIOUS); }

  // Writes the next block. `at` starts at 0. Done only after the whole file has
  // been read back with the right hash.
  DailyCheckStep write(const char* path, const uint8_t* bytes, size_t length, const char* sha256, size_t& at) {
    if (!fs_.exists(DAILY_CHECK_DIR) && !fs_.mkdir(DAILY_CHECK_DIR)) return DailyCheckStep::Failed;
    if (at < length) {
      const size_t part = length - at < DAILY_CHECK_STEP_BYTES ? length - at : DAILY_CHECK_STEP_BYTES;
      auto file = fs_.open(path, at ? "a" : "w");
      if (!file) return DailyCheckStep::Failed;
      const size_t written = file.write(bytes + at, part);
      file.close();
      if (written != part) return DailyCheckStep::Failed;
      at += part;
      return DailyCheckStep::More;
    }
    return matches(path, length, sha256) ? DailyCheckStep::Done : DailyCheckStep::Failed;
  }

  bool writeAll(const char* path, const uint8_t* bytes, size_t length, const char* sha256) {
    size_t at = 0;
    DailyCheckStep step = DailyCheckStep::More;
    while (step == DailyCheckStep::More) step = write(path, bytes, length, sha256, at);
    return step == DailyCheckStep::Done;
  }

  bool matches(const char* path, size_t length, const char* sha256) {
    auto file = fs_.open(path, "r");
    if (!file) return false;
    bool ok = file.size() == length;
    Hash hash;
    hash.init();
    uint8_t chunk[512];
    size_t done = 0;
    while (ok && done < length) {
      const size_t want = length - done < sizeof(chunk) ? length - done : sizeof(chunk);
      ok = file.read(chunk, want) == want;
      if (ok) hash.update(chunk, want);
      done += want;
    }
    file.close();
    char hex[65] = {};
    hash.hex(hex);
    return ok && std::strcmp(hex, sha256) == 0;
  }

  // The offer's files as they lie here now, every byte.
  bool intact(const DailyCheckOffer& offer) {
    for (uint8_t item = 0; item <= offer.fileCount; item++) {
      const DailyCheckItem& wanted = dailyCheckItem(offer, item);
      if (!matches(dailyCheckItemPath(item), wanted.bytes, wanted.sha256)) return false;
    }
    return true;
  }

  // The last write of staging: from here on the offer is "staged".
  bool finish(const DailyCheckOffer& offer) {
    if (!fs_.exists(DAILY_CHECK_DIR) && !fs_.mkdir(DAILY_CHECK_DIR)) return false;
    char seal[65] = {};
    sealOf(offer, seal);
    {
      auto file = fs_.open(DAILY_CHECK_MARKER_TEMP, "w");
      if (!file) return false;
      const size_t wrote = file.write(reinterpret_cast<const uint8_t*>(&offer), sizeof(offer)) +
          file.write(reinterpret_cast<const uint8_t*>(seal), sizeof(seal));
      file.close();
      if (wrote != sizeof(offer) + sizeof(seal)) return false;
    }
    return fs_.rename(DAILY_CHECK_MARKER_TEMP, DAILY_CHECK_MARKER);
  }

  // False when nothing whole is staged. Sizes only: hashes are checked again
  // before the switch, not at every start.
  bool load(DailyCheckOffer& offer) {
    dailyCheckClear(offer);
    if (!fs_.exists(DAILY_CHECK_MARKER)) return false;
    auto file = fs_.open(DAILY_CHECK_MARKER, "r");
    if (!file) return false;
    char seal[65] = {}, wanted[65] = {};
    bool ok = file.size() == sizeof(offer) + sizeof(seal) &&
        file.read(reinterpret_cast<uint8_t*>(&offer), sizeof(offer)) == sizeof(offer) &&
        file.read(reinterpret_cast<uint8_t*>(seal), sizeof(seal)) == sizeof(seal);
    file.close();
    if (ok) {
      sealOf(offer, wanted);
      ok = std::memcmp(seal, wanted, sizeof(seal)) == 0 && dailyCheckOfferId(offer.id) &&
          offer.fileCount <= kDailyCheckMaxFiles;
    }
    for (uint8_t item = 0; ok && item <= offer.fileCount; item++) {
      auto part = fs_.open(dailyCheckItemPath(item), "r");
      ok = part && part.size() == dailyCheckItem(offer, item).bytes;
      if (part) part.close();
    }
    if (!ok) dailyCheckClear(offer);
    return ok;
  }

 private:
  bool remove(const char* path) { return !fs_.exists(path) || fs_.remove(path); }
  static void sealOf(const DailyCheckOffer& offer, char out[65]) {
    Hash hash;
    hash.init();
    hash.update(reinterpret_cast<const uint8_t*>(&offer), sizeof(offer));
    hash.hex(out);
  }
  Fs& fs_;
};

}  // namespace lightweaver
