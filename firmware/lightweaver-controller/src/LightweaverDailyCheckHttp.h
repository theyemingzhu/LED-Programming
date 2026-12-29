#pragma once

// Reads one HTTP/1.1 answer, a piece at a time, from a connection that has
// already been checked. Only what the daily check needs: a status, a length or
// chunks, the Date, and the body. A redirect is refused, never followed.
// No Arduino here: tests/daily-check.cpp feeds it every way a network can cut.

#include <cstddef>
#include <cstdint>
#include <cstring>

namespace lightweaver {

// "Sun, 06 Nov 1994 08:49:37 GMT" as seconds since 1970, or 0.
inline uint32_t httpDateEpoch(const char* text) {
  if (!text || std::strlen(text) < 29) return 0;
  const auto digits = [&](size_t at, size_t count) {
    uint32_t value = 0;
    for (size_t i = 0; i < count; i++) {
      const char c = text[at + i];
      if (c < '0' || c > '9') return 0xFFFFFFFFU;
      value = value * 10 + static_cast<uint32_t>(c - '0');
    }
    return value;
  };
  static const char months[] = "JanFebMarAprMayJunJulAugSepOctNovDec";
  uint32_t month = 0;
  while (month < 12 && std::strncmp(months + month * 3, text + 8, 3) != 0) month++;
  const uint32_t day = digits(5, 2), year = digits(12, 4);
  const uint32_t hour = digits(17, 2), minute = digits(20, 2), second = digits(23, 2);
  if (month >= 12 || day < 1 || day > 31 || year < 1970 || year > 2100 || hour > 23 ||
      minute > 59 || second > 60) return 0;
  // Days from the civil date (Howard Hinnant's algorithm).
  const uint32_t m = month + 1;
  const uint32_t y = m <= 2 ? year - 1 : year;
  const uint32_t era = y / 400, yoe = y - era * 400;
  const uint32_t doy = (153 * (m > 2 ? m - 3 : m + 9) + 2) / 5 + day - 1;
  const uint32_t days = era * 146097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719468;
  return days * 86400U + hour * 3600U + minute * 60U + second;
}

class HttpAnswerReader {
 public:
  explicit HttpAnswerReader(size_t maxBody) : maxBody_(maxBody) {}

  bool done() const { return state_ == State::Done; }
  const char* problem() const { return problem_; }   // nullptr while all is well
  int status() const { return status_; }
  size_t bodyBytes() const { return bodyBytes_; }
  uint32_t dateEpoch() const { return dateEpoch_; }

  // sink(bytes, count) -> bool takes body bytes. Returns false on a problem.
  template <class Sink>
  bool feed(const uint8_t* data, size_t count, Sink&& sink) {
    size_t at = 0;
    while (at < count && !problem_ && state_ != State::Done) {
      if (state_ == State::Length || state_ == State::ChunkData || state_ == State::ToEnd) {
        size_t part = count - at;
        if (state_ != State::ToEnd && part > left_) part = left_;
        if (part > maxBody_ - bodyBytes_) return fail("the answer is too large");
        if (!sink(data + at, part)) return fail("the answer could not be kept");
        at += part;
        bodyBytes_ += part;
        if (state_ == State::ToEnd) continue;
        left_ -= part;
        if (!left_) state_ = state_ == State::Length ? State::Done : State::ChunkEnd;
        continue;
      }
      const char c = static_cast<char>(data[at++]);
      if (c != '\n') {
        const bool head = state_ == State::Status || state_ == State::Headers || state_ == State::Trailer;
        if (head && ++headBytes_ > kMaxHead) return fail("the answer has too many headers");
        if (used_ + 1 < sizeof(line_)) line_[used_++] = c;
        continue;
      }
      if (used_ && line_[used_ - 1] == '\r') used_--;
      line_[used_] = 0;
      const bool empty = used_ == 0;
      used_ = 0;
      if (!line(empty)) return false;
    }
    return problem_ == nullptr;
  }

  // The other side closed the connection.
  bool close() {
    if (problem_) return false;
    if (state_ == State::ToEnd) state_ = State::Done;
    return state_ == State::Done || fail("the connection was cut");
  }

 private:
  enum class State : uint8_t { Status, Headers, Length, ChunkSize, ChunkData, ChunkEnd, Trailer, ToEnd, Done };
  static constexpr size_t kMaxHead = 16384;

  bool fail(const char* problem) { problem_ = problem; return false; }

  static bool same(const char* left, const char* right, size_t count) {
    for (size_t i = 0; i < count; i++) {
      char a = left[i], b = right[i];
      if (a >= 'A' && a <= 'Z') a = static_cast<char>(a + 32);
      if (a != b) return false;
    }
    return true;
  }
  const char* header(const char* lowerName) const {
    const size_t length = std::strlen(lowerName);
    if (std::strlen(line_) <= length || !same(line_, lowerName, length) || line_[length] != ':') return nullptr;
    const char* value = line_ + length + 1;
    while (*value == ' ' || *value == '\t') value++;
    return value;
  }

  bool line(bool empty) {
    switch (state_) {
      case State::Status:
        if (std::strncmp(line_, "HTTP/1.", 7) != 0 || std::strlen(line_) < 12 || line_[8] != ' ')
          return fail("the answer is not a web answer");
        status_ = 0;
        for (size_t i = 9; i < 12; i++) {
          if (line_[i] < '0' || line_[i] > '9') return fail("the answer is not a web answer");
          status_ = status_ * 10 + (line_[i] - '0');
        }
        state_ = State::Headers;
        return true;
      case State::Headers: {
        if (empty) return headersDone();
        const char* value = nullptr;
        if ((value = header("content-length"))) {
          uint64_t length = 0;
          if (!*value) return fail("the answer has no readable length");
          for (; *value && *value != ' '; value++) {
            if (*value < '0' || *value > '9' || length > maxBody_) return fail("the answer is too large");
            length = length * 10 + static_cast<uint32_t>(*value - '0');
          }
          if (length > maxBody_) return fail("the answer is too large");
          if (hasLength_ && left_ != length) return fail("the answer has two lengths");
          hasLength_ = true;
          left_ = static_cast<size_t>(length);
        } else if ((value = header("transfer-encoding"))) {
          if (std::strlen(value) != 7 || !same(value, "chunked", 7)) return fail("the answer is packed in an unknown way");
          chunked_ = true;
        } else if ((value = header("content-encoding"))) {
          if (std::strlen(value) != 8 || !same(value, "identity", 8)) return fail("the answer is packed in an unknown way");
        } else if ((value = header("date"))) {
          dateEpoch_ = httpDateEpoch(value);
        }
        return true;
      }
      case State::ChunkSize: {
        size_t size = 0, digits = 0;
        for (const char* c = line_; *c && *c != ';' && *c != ' '; c++, digits++) {
          const int nibble = *c >= '0' && *c <= '9' ? *c - '0' : *c >= 'a' && *c <= 'f' ? *c - 'a' + 10 :
              *c >= 'A' && *c <= 'F' ? *c - 'A' + 10 : -1;
          if (nibble < 0 || digits >= 7) return fail("the answer has a broken piece");
          size = size * 16 + static_cast<size_t>(nibble);
        }
        if (!digits) return fail("the answer has a broken piece");
        left_ = size;
        state_ = size ? State::ChunkData : State::Trailer;
        return true;
      }
      case State::ChunkEnd:
        if (!empty) return fail("the answer has a broken piece");
        state_ = State::ChunkSize;
        return true;
      case State::Trailer:
        if (empty) state_ = State::Done;
        return true;
      default:
        return true;
    }
  }

  bool headersDone() {
    if (status_ >= 100 && status_ < 200) {  // "continue": the real answer follows
      state_ = State::Status;
      return true;
    }
    if (status_ >= 300 && status_ < 400) return fail("the website sent the card somewhere else");
    if (status_ != 200) return fail("the website said no");
    state_ = chunked_ ? State::ChunkSize : hasLength_ ? (left_ ? State::Length : State::Done) : State::ToEnd;
    return true;
  }

  size_t maxBody_;
  State state_ = State::Status;
  const char* problem_ = nullptr;
  int status_ = 0;
  bool hasLength_ = false;
  bool chunked_ = false;
  size_t left_ = 0;
  size_t bodyBytes_ = 0;
  size_t headBytes_ = 0;
  uint32_t dateEpoch_ = 0;
  size_t used_ = 0;
  char line_[256] = {};
};

}  // namespace lightweaver
