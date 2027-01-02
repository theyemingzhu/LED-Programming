#pragma once
#include <stdint.h>
#include <stddef.h>
#include <string.h>

// The network controller is a RAM-only, per-boot fence above the existing
// operation-specific owner capabilities. Only a deliberate claim or takeover
// changes owner. Polls, frames and ordinary writes cannot claim or renew.
namespace lightweaver {
static constexpr uint32_t kControllerLifetimeMs = 15000;
enum class ControllerResult { Accepted, Invalid, BindingChanged, Changed, Held, Busy };

struct ControllerRequest {
  const char* action;
  const char* id;
  uint32_t generation;
  const char* label;
  const char* screen;
  int8_t busy;  // -1 preserves a reservation on renewal
  const char* source;  // display only: omitted preserves, empty clears
};

class ControllerLease {
 public:
  uint32_t generation() const { return generation_; }
  bool active() const { return credential_[0] != 0; }
  bool reserved() const { return reserved_; }
  const char* label() const { return label_; }
  const char* screen() const { return screen_; }
  const char* source() const { return source_; }
  uint32_t remaining(uint32_t now) const {
    const uint32_t elapsed = now - renewed_;
    return active() && elapsed < kControllerLifetimeMs ? kControllerLifetimeMs - elapsed : 0;
  }
  bool expire(uint32_t now, bool critical) {
    if (!active() || remaining(now) || critical) return false;
    retire();
    return true;
  }
  // A delayed claim from before an accepted network change cannot arrive
  // on the new network using the idle generation from the old one.
  void fenceIdle() { if (!active()) retire(); }
  ControllerResult change(const ControllerRequest& request, uint32_t now,
                          bool exact, bool critical) {
    using R = ControllerResult;
    expire(now, critical);
    if (!exact) return R::BindingChanged;
    if (!validId(request.id) || !request.action || !validText(request.label)
        || !validText(request.screen) || request.busy < -1 || request.busy > 1
        || strstr(request.label, request.id) || strstr(request.screen, request.id)) return R::Invalid;
    if (request.source && (!validText(request.source, sizeof(source_) - 1)
        || strstr(request.source, request.id)
        || (active() && strstr(request.source, credential_)))) return R::Invalid;
    if (request.generation != generation_) return R::Changed;
    const bool renew = !strcmp(request.action, "renew");
    const bool release = !strcmp(request.action, "release");
    const bool take = !strcmp(request.action, "take");
    const bool claim = !strcmp(request.action, "claim");
    if (!renew && !release && !take && !claim) return R::Invalid;
    if (renew || release) {
      if (!active()) return R::Changed;
      if (!matches(request.id)) return R::Held;
      if (release) {
        if (critical || reserved_) return R::Busy;
        retire();
        return R::Accepted;
      }
    } else {
      if (critical || reserved_) return R::Busy;
      if (take && (!active() || matches(request.id))) return R::Changed;
      if (claim && active()) return R::Held;
      retire();
      strcpy(credential_, request.id);
    }
    renewed_ = now;
    if (request.busy >= 0) reserved_ = request.busy == 1;
    if (request.label[0]) strcpy(label_, request.label);
    if (request.screen[0]) strcpy(screen_, request.screen);
    if (request.source) strcpy(source_, request.source);
    if (!label_[0]) strcpy(label_, "Studio");
    return R::Accepted;
  }
  // Never silently downgrade a fenced request to a legacy request. Even on
  // an idle board an old stop, frame or save must keep its original fence.
  ControllerResult admit(bool fenced, const char* id, uint32_t generation, bool exact,
                         bool critical, bool continuation) const {
    using R = ControllerResult;
    if (fenced) {
      if (!exact) return R::BindingChanged;
      if (!active() || generation != generation_) return R::Changed;
      if (!validId(id) || !matches(id)) return R::Held;
    } else if (active()) return R::Held;
    return critical && !continuation ? R::Busy : R::Accepted;
  }

 private:
  uint32_t generation_ = 0;
  uint32_t renewed_ = 0;
  bool reserved_ = false;
  char credential_[65] = {};
  char label_[49] = {};
  char screen_[49] = {};
  char source_[97] = {};
  static bool validId(const char* text) {
    if (!text) return false;
    size_t i = 0;
    for (; text[i]; ++i) {
      const char c = text[i];
      if (i >= 64 || !((c >= '0' && c <= '9') || (c >= 'a' && c <= 'z')
          || (c >= 'A' && c <= 'Z') || c == '_' || c == '-')) return false;
    }
    return i >= 16;
  }
  static bool validText(const char* text, size_t limit = 48) {
    if (!text) return false;
    const auto* bytes = reinterpret_cast<const unsigned char*>(text);
    for (size_t i = 0; bytes[i];) {
      const auto c = bytes[i++];
      if (i > limit || c < 32 || c == 127) return false;
      if (c < 128) continue;
      // Status is UTF-8 JSON. Reject incomplete/overlong characters,
      // surrogate halves, control codes and values above U+10FFFF.
      if (c < 0xc2 || c > 0xf4) return false;
      const size_t end = i + (c < 0xe0 ? 1 : c < 0xf0 ? 2 : 3);
      if (end > limit || (c == 0xc2 && bytes[i] < 0xa0)
          || (c == 0xe0 && bytes[i] < 0xa0) || (c == 0xed && bytes[i] >= 0xa0)
          || (c == 0xf0 && bytes[i] < 0x90) || (c == 0xf4 && bytes[i] >= 0x90)) return false;
      while (i < end) if ((bytes[i++] & 0xc0) != 0x80) return false;
    }
    return true;
  }
  bool matches(const char* id) const {
    const size_t length = strlen(id);
    uint8_t difference = 0;
    for (size_t i = 0; i < sizeof(credential_); ++i)
      difference |= credential_[i] ^ (i < length ? id[i] : 0);
    return difference == 0;
  }
  void retire() {
    if (++generation_ == 0) ++generation_;
    memset(credential_, 0, sizeof(credential_));
    memset(label_, 0, sizeof(label_));
    memset(screen_, 0, sizeof(screen_));
    memset(source_, 0, sizeof(source_));
    reserved_ = false;
  }
};
}  // namespace lightweaver
