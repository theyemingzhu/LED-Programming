#pragma once

// Large fixed tables that live outside the card's scarce internal RAM.
//
// RuntimeConfig used to hold its look table and zone-set table inline, and the
// recipe registry sat in static RAM beside them, so the card paid for them
// several times over (the config, a duplicate look table in main.cpp, and a
// parse temporary on every save). On the ESP32-S3 card the internal RAM is the
// scarce resource (Wi-Fi, the web server and the renderer all draw from it)
// while 8 MB of PSRAM sits mostly idle. LwTable puts one table in PSRAM and
// falls back to a smaller internal table when PSRAM cannot be had, so the card
// still boots and reports the capacity it really has.
//
// Rules this type keeps:
//   - The constructor allocates nothing, so a static or stack RuntimeConfig
//     costs no heap at static-init time. ensure() allocates; setup() calls it
//     before anything reads a table.
//   - operator[] is bounds-safe: an index past capacity (or any index while no
//     table could be made) answers a shared scratch element instead of reading
//     past the block. Callers bound their loops by capacity(); this is the
//     backstop, not the contract.
//   - Copy assigns element by element. Move swaps the blocks, which is what
//     lets a parse temporary hand its tables to the live config for free.
//   - Host builds (no ESP_PLATFORM) use malloc and treat it as "PSRAM", so the
//     same tests run unchanged. lwTableSimulatePsramFailure lets a test take
//     the fallback path.

#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <new>
#include <utility>

#if defined(ESP_PLATFORM)
#include <esp_heap_caps.h>
#endif

// Free internal heap below which a save, stage or wiring check refuses before
// it writes anything. A project parse needs room for its own Strings, which
// live in internal RAM; running the heap dry mid-save is how a card restarts.
// Tune on the bench (docs/ card-room plan, section 5).
constexpr size_t LW_CONFIG_MIN_INTERNAL_FREE_BYTES = 40960;

// Wire value of capabilities.largeTables. Studio reads limits from the card
// when this is at least 1.
constexpr uint8_t LW_LARGE_TABLES_VERSION = 1;

// Shown when the internal heap guard refuses. One sentence, no jargon.
constexpr const char* LW_MESSAGE_LOW_MEMORY =
    "The card is too low on memory to take this project. Restart the card and send it again. "
    "Nothing on the card was changed.";
constexpr const char* LW_MESSAGE_NO_PROJECT_TABLE =
    "The card could not make room for a project.";

// Test hook: true makes the next large allocations behave as if PSRAM were
// absent. Never set on the card.
// One flag shared by every translation unit without C++17 inline variables.
inline bool& lwTableSimulatePsramFailureFlag() { static bool flag = false; return flag; }
#define lwTableSimulatePsramFailure (lwTableSimulatePsramFailureFlag())
// Test hook: true makes lwInternalHeapLow() report low memory on the host.
// One flag shared by every translation unit without C++17 inline variables.
inline bool& lwTableSimulateLowInternalHeapFlag() { static bool flag = false; return flag; }
#define lwTableSimulateLowInternalHeap (lwTableSimulateLowInternalHeapFlag())

inline void* lwLargeAlloc(size_t bytes, bool& inPsram) {
  inPsram = false;
  if (bytes == 0) return nullptr;
  if (!lwTableSimulatePsramFailure) {
#if defined(ESP_PLATFORM)
    void* block = heap_caps_malloc(bytes, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
    if (block) {
      inPsram = true;
      return block;
    }
#else
    void* block = std::malloc(bytes);
    if (block) {
      inPsram = true;
      return block;
    }
#endif
  }
  return nullptr;
}

// Internal-heap (or host) allocation, the fallback when PSRAM is not there.
inline void* lwInternalAlloc(size_t bytes) {
  if (bytes == 0) return nullptr;
  return std::malloc(bytes);
}

inline void lwLargeFree(void* block) {
  if (!block) return;
#if defined(ESP_PLATFORM)
  heap_caps_free(block);
#else
  std::free(block);
#endif
}

// One object of type T from PSRAM, falling back to the internal heap. Freed
// with lwDeleteLarge. Used for the parse temporary of a project, which is the
// largest short-lived object the card makes.
template <class T>
T* lwNewLarge() {
  bool inPsram = false;
  void* block = lwLargeAlloc(sizeof(T), inPsram);
  if (!block) block = lwInternalAlloc(sizeof(T));
  if (!block) return nullptr;
  return new (block) T();
}

template <class T>
void lwDeleteLarge(T* object) {
  if (!object) return;
  object->~T();
  lwLargeFree(object);
}

// Puts an object back to its default state without building a temporary of
// the same size on the stack (`x = T{}` does). For big T only.
template <class T>
inline void lwResetInPlace(T& object) {
  object.~T();
  new (&object) T();
}

// Test hook: true makes every LwScratch come back empty, as if neither PSRAM
// nor the internal heap had room. Never set on the card.
// One flag shared by every translation unit without C++17 inline variables.
inline bool& lwTableSimulateScratchFailureFlag() { static bool flag = false; return flag; }
#define lwTableSimulateScratchFailure (lwTableSimulateScratchFailureFlag())

// Scratch storage for one T that is too big for the loop task's 8 KB stack.
//
// Rule (pinned by tests/stack-frame-guard.mjs): a function reachable at boot,
// config load or save must not declare a local array or struct sized by a
// card limit (LW_MAX_LOOKS, LW_MAX_ZONES, LW_MAX_RANGES_PER_ZONE,
// LW_MAX_ZONE_SETS, LW_MAX_PLAYLIST_ENTRIES, ...). Those functions nest (a
// save runs validate, which runs the parse, which runs the playlist decoder),
// so their frames add up on one stack. Hold the table in an LwScratch instead:
// PSRAM first, internal heap as the fallback, nothing (operator bool false)
// when neither has room. The caller then refuses with an existing sentence
// (LW_MESSAGE_NO_PROJECT_TABLE) and never touches a null pointer.
template <class T>
class LwScratch {
 public:
  LwScratch() : object_(lwTableSimulateScratchFailure ? nullptr : lwNewLarge<T>()) {}
  ~LwScratch() { lwDeleteLarge(object_); }
  LwScratch(const LwScratch&) = delete;
  LwScratch& operator=(const LwScratch&) = delete;

  explicit operator bool() const { return object_ != nullptr; }
  T* get() const { return object_; }
  T& operator*() const { return *object_; }
  T* operator->() const { return object_; }

 private:
  T* object_;
};

// A plain array as an object, so LwScratch<LwArrayBlock<String, LW_MAX_LOOKS>>
// holds N elements off the stack. Bounds-checked: an index past N answers the
// last element rather than reading past the block.
template <class T, size_t N>
struct LwArrayBlock {
  T items[N];
  T& operator[](size_t index) { return items[index < N ? index : N - 1]; }
  const T& operator[](size_t index) const { return items[index < N ? index : N - 1]; }
  static constexpr size_t size() { return N; }
};

// True when the internal heap is too low to start taking a project.
inline bool lwInternalHeapLow() {
#if defined(ESP_PLATFORM)
  return heap_caps_get_free_size(MALLOC_CAP_INTERNAL) < LW_CONFIG_MIN_INTERNAL_FREE_BYTES;
#else
  return lwTableSimulateLowInternalHeap;
#endif
}

template <class T, size_t N, size_t FallbackN>
class LwTable {
  static_assert(N > 0 && FallbackN > 0 && FallbackN <= N, "fallback must be a real, smaller table");
  static_assert(N <= 255, "table counters are uint8_t");

 public:
  LwTable() = default;
  ~LwTable() { release(); }

  LwTable(const LwTable& other) { copyFrom(other); }
  LwTable(LwTable&& other) noexcept { swapWith(other); }
  LwTable& operator=(const LwTable& other) {
    if (this != &other) copyFrom(other);
    return *this;
  }
  LwTable& operator=(LwTable&& other) noexcept {
    if (this != &other) swapWith(other);
    return *this;
  }

  // Allocates the table if it is not there yet. N elements in PSRAM, else
  // FallbackN on the internal heap, else nothing (capacity 0). Safe to call
  // again; never reallocates a table that exists.
  bool ensure() {
    if (data_) return true;
    bool inPsram = false;
    void* block = lwLargeAlloc(sizeof(T) * N, inPsram);
    size_t count = N;
    if (!block) {
      block = lwInternalAlloc(sizeof(T) * FallbackN);
      count = FallbackN;
      inPsram = false;
    }
    if (!block) return false;
    T* elements = static_cast<T*>(block);
    for (size_t i = 0; i < count; i++) new (&elements[i]) T();
    data_ = elements;
    capacity_ = static_cast<uint8_t>(count);
    inPsram_ = inPsram;
    return true;
  }

  // Frees the table (capacity back to 0).
  void release() {
    if (!data_) return;
    for (size_t i = 0; i < capacity_; i++) data_[i].~T();
    lwLargeFree(data_);
    data_ = nullptr;
    capacity_ = 0;
    inPsram_ = false;
  }

  uint8_t capacity() const { return capacity_; }
  bool inPsram() const { return inPsram_; }
  bool allocated() const { return data_ != nullptr; }
  static constexpr uint8_t maxCapacity() { return static_cast<uint8_t>(N); }
  static constexpr size_t elementBytes() { return sizeof(T); }
  size_t bytes() const { return sizeof(T) * capacity_; }

  T* data() { return data_; }
  const T* data() const { return data_; }
  T* begin() { return data_; }
  T* end() { return data_ + capacity_; }
  const T* begin() const { return data_; }
  const T* end() const { return data_ + capacity_; }

  T& operator[](size_t index) {
    if (!data_) ensure();
    if (index >= capacity_) return scratch();
    return data_[index];
  }
  const T& operator[](size_t index) const {
    if (index >= capacity_) return scratch();
    return data_[index];
  }

 private:
  static T& scratch() {
    static T element;
    return element;
  }

  void copyFrom(const LwTable& other) {
    if (!other.data_) {
      release();
      return;
    }
    if (data_ && capacity_ < other.capacity_) release();
    if (!data_) ensure();
    const size_t count = capacity_ < other.capacity_ ? capacity_ : other.capacity_;
    for (size_t i = 0; i < count; i++) data_[i] = other.data_[i];
  }

  void swapWith(LwTable& other) {
    std::swap(data_, other.data_);
    std::swap(capacity_, other.capacity_);
    std::swap(inPsram_, other.inPsram_);
  }

  T* data_ = nullptr;
  uint8_t capacity_ = 0;
  bool inPsram_ = false;
};
