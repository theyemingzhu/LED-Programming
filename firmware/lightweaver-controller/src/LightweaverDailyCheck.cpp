#include "LightweaverDailyCheck.h"

#if defined(ARDUINO_ARCH_ESP32)

#include <FS.h>
#include <Preferences.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <esp_heap_caps.h>
#include <esp_ota_ops.h>
#include <esp_system.h>
#include <esp_task_wdt.h>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>
#include <mbedtls/platform.h>
#include <mbedtls/sha256.h>

#include <atomic>
#include <new>

#include "LightweaverConfigFileStore.h"
#include "LightweaverCrashRecorder.h"
#include "LightweaverDailyCheckEngine.h"
#include "LightweaverDailyCheckHttp.h"
#include "LightweaverDailyCheckJson.h"
#include "LightweaverFirmwareBootHealth.h"
#include "LightweaverFirmwareTrial.h"
#include "LightweaverFirmwareUpdate.h"
#include "LightweaverHttpFrameStream.h"
#include "LightweaverMedia.h"
#include "LightweaverProjectRepository.h"
#include "LightweaverPsramJson.h"
#include "LightweaverRootBundle.h"
#include "LightweaverRuntimeApi.h"
#include "LightweaverStorage.h"
#include "LightweaverTable.h"
#include "LightweaverWeb.h"

#ifndef LW_BUILD_ID
#define LW_BUILD_ID "dev"
#endif
#ifndef LW_FIRMWARE_VERSION
#define LW_FIRMWARE_VERSION "1.0.0"
#endif

using namespace lightweaver;

namespace {

// In the card's own NVS namespace, which a factory reset clears and which a
// project save, a cleared project and an update leave alone.
constexpr const char* kNamespace = "lightweaver";
constexpr const char* kTokenKey = "dcToken";
constexpr const char* kRecordKey = "dcState";

// A secure connection takes about 25 KB of internal memory next to the task's
// stack once its two large buffers are in PSRAM. Below this the check waits.
constexpr size_t kMinInternalFree = 48U * 1024U;
constexpr size_t kMinInternalBlock = 16U * 1024U;
constexpr uint32_t kTaskStackBytes = 12U * 1024U;
constexpr uint32_t kConnectSeconds = 10;
constexpr uint32_t kHandshakeSeconds = 15;
constexpr uint32_t kStallMs = 15000;
constexpr uint32_t kSmallJobMs = 60000;
constexpr uint32_t kImageJobMs = 15UL * 60UL * 1000UL;

struct CardHash {
  mbedtls_sha256_context context;
  CardHash() { mbedtls_sha256_init(&context); }
  ~CardHash() { mbedtls_sha256_free(&context); }
  CardHash(const CardHash&) = delete;
  CardHash& operator=(const CardHash&) = delete;
  void init() { mbedtls_sha256_starts_ret(&context, 0); }
  void update(const uint8_t* bytes, size_t count) { mbedtls_sha256_update_ret(&context, bytes, count); }
  void hex(char out[65]) {
    uint8_t digest[32] = {};
    mbedtls_sha256_finish_ret(&context, digest);
    for (size_t i = 0; i < 32; i++) snprintf(out + i * 2, 3, "%02x", digest[i]);
  }
};
using CardStaging = DailyCheckStaging<fs::FS, CardHash>;

void sha256Hex(const uint8_t* bytes, size_t count, char out[65]) {
  CardHash hash;
  hash.init();
  hash.update(bytes, count);
  hash.hex(out);
}

// mbedTLS in this core takes everything from internal memory, two 17 KB record
// buffers included. Those two go to PSRAM; keys and numbers stay internal.
void* tlsCalloc(size_t count, size_t size) {
  if (size && count > SIZE_MAX / size) return nullptr;
  if (count * size >= 8192) {
    void* block = heap_caps_calloc(count, size, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
    if (block) return block;
  }
  return heap_caps_calloc(count, size, MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT);
}

// ---- The network task --------------------------------------------------------
//
// One job at a time. The loop fills in the job, starts the task and only looks
// at `state`; the task owns every other field until it stores Finished as its
// last act. The task never touches flash, the project or the lights.

enum NetState : uint8_t { NetFree, NetRunning, NetFinished };
enum class NetKind : uint8_t {
  Body,     // a whole small answer into `out`
#if LW_SELF_INSTALL
  Image,    // a large one through `chunks`, for the loop to write
  Verify,   // no network: reads the unused slot back
#endif
};

struct NetJob {
  std::atomic<uint8_t> state{NetFree};
  std::atomic<bool> cancel{false};
  bool left = false;               // loop only: nobody waits for this one any more
  NetKind kind = NetKind::Body;
  char path[160] = {};
  char token[kDailyCheckTokenChars + 1] = {};  // empty: not sent
  char* ask = nullptr;             // a POST when set
  size_t askBytes = 0;
  uint8_t* out = nullptr;
  size_t maxBytes = 0;
  size_t bytes = 0;
  uint32_t epoch = 0;
  const char* problem = nullptr;
#if LW_SELF_INSTALL
  static constexpr size_t kChunkBytes = 16384;
  uint8_t* chunks[2] = {nullptr, nullptr};
  std::atomic<size_t> filled[2] = {{0}, {0}};   // 0: the task may write it
  uint8_t writing = 0;
  size_t used = 0;
  const LightweaverSignedRelease* release = nullptr;
#endif
};
NetJob g_job;

void clearJob() {
  if (g_job.ask) heap_caps_free(g_job.ask);
  if (g_job.out) heap_caps_free(g_job.out);
  g_job.ask = nullptr;
  g_job.out = nullptr;
#if LW_SELF_INSTALL
  for (uint8_t i = 0; i < 2; i++) {
    if (g_job.chunks[i]) heap_caps_free(g_job.chunks[i]);
    g_job.chunks[i] = nullptr;
    g_job.filled[i].store(0);
  }
  g_job.writing = 0;
  g_job.used = 0;
#endif
  memset(g_job.token, 0, sizeof(g_job.token));
  g_job.askBytes = g_job.maxBytes = g_job.bytes = 0;
  g_job.epoch = 0;
  g_job.problem = nullptr;
  g_job.left = false;
  g_job.cancel.store(false);
  g_job.state.store(NetFree, std::memory_order_release);
}

#if LW_SELF_INSTALL
bool handChunk(size_t bytes) {
  g_job.filled[g_job.writing].store(bytes, std::memory_order_release);
  g_job.writing ^= 1;
  g_job.used = 0;
  return true;
}
bool takeImageBytes(const uint8_t* bytes, size_t count) {
  while (count) {
    // The loop writes 4 KB for each pass; until a chunk is free, wait here.
    while (g_job.filled[g_job.writing].load(std::memory_order_acquire)) {
      if (g_job.cancel.load()) return false;
      vTaskDelay(pdMS_TO_TICKS(10));
    }
    const size_t room = NetJob::kChunkBytes - g_job.used;
    const size_t part = count < room ? count : room;
    memcpy(g_job.chunks[g_job.writing] + g_job.used, bytes, part);
    g_job.used += part;
    bytes += part;
    count -= part;
    if (g_job.used == NetJob::kChunkBytes) handChunk(g_job.used);
  }
  return true;
}
#endif

bool takeBytes(const uint8_t* bytes, size_t count) {
#if LW_SELF_INSTALL
  if (g_job.kind == NetKind::Image) return takeImageBytes(bytes, count);
#endif
  if (count > g_job.maxBytes - g_job.bytes) return false;
  memcpy(g_job.out + g_job.bytes, bytes, count);
  g_job.bytes += count;
  return true;
}

// Returns a problem, or nullptr.
const char* talk(WiFiClientSecure& client) {
  const uint32_t startedAt = millis();
#if LW_SELF_INSTALL
  const uint32_t allowedMs = g_job.kind == NetKind::Image ? kImageJobMs : kSmallJobMs;
#else
  const uint32_t allowedMs = kSmallJobMs;
#endif
  client.setCACertBundle(LW_ROOT_BUNDLE);
  client.setTimeout(kConnectSeconds);
  client.setHandshakeTimeout(kHandshakeSeconds);
  if (!client.connect(kDailyCheckHost, 443)) return "no secure connection to the website";
  if (g_job.cancel.load()) return "stopped";

  char head[512];
  int length = snprintf(head, sizeof(head),
      "%s %s HTTP/1.1\r\nHost: %s\r\nUser-Agent: Lightweaver-Card/%s\r\n"
      "Accept-Encoding: identity\r\nConnection: close\r\n",
      g_job.ask ? "POST" : "GET", g_job.path, kDailyCheckHost, LW_FIRMWARE_VERSION);
  if (length > 0 && g_job.token[0]) {
    length += snprintf(head + length, sizeof(head) - length, "Authorization: Bearer %s\r\n", g_job.token);
  }
  if (length > 0 && g_job.ask) {
    length += snprintf(head + length, sizeof(head) - length,
        "Content-Type: application/json\r\nContent-Length: %u\r\n", static_cast<unsigned>(g_job.askBytes));
  }
  if (length <= 0 || length + 3 > static_cast<int>(sizeof(head))) return "the question is too long";
  memcpy(head + length, "\r\n", 3);
  length += 2;
  const bool headSent = client.write(reinterpret_cast<const uint8_t*>(head), length) == static_cast<size_t>(length);
  memset(head, 0, sizeof(head));
  if (!headSent) return "the question could not be sent";
  for (size_t at = 0; at < g_job.askBytes;) {
    if (g_job.cancel.load()) return "stopped";
    const size_t part = g_job.askBytes - at < 1024 ? g_job.askBytes - at : 1024;
    if (client.write(reinterpret_cast<const uint8_t*>(g_job.ask) + at, part) != part)
      return "the question could not be sent";
    at += part;
    vTaskDelay(1);
  }

  HttpAnswerReader reader(g_job.maxBytes);
  uint8_t piece[1024];
  uint32_t lastByteAt = millis();
  while (!reader.done()) {
    if (g_job.cancel.load()) return "stopped";
    const uint32_t now = millis();
    if (now - startedAt > allowedMs) return "the website took too long";
    const int waiting = client.available();
    if (waiting > 0) {
      const int got = client.read(piece, sizeof(piece));
      if (got > 0) {
        if (!reader.feed(piece, static_cast<size_t>(got), takeBytes)) return reader.problem();
        // Not `now`: taking an image piece can have waited for the flash.
        lastByteAt = millis();
        vTaskDelay(1);  // the idle task of this core feeds the watchdog
        continue;
      }
    }
    if (!client.connected()) {
      if (!reader.close()) return reader.problem();
      break;
    }
    if (now - lastByteAt > kStallMs) return "the website went quiet";
    vTaskDelay(pdMS_TO_TICKS(10));
  }
  g_job.epoch = reader.dateEpoch();
#if LW_SELF_INSTALL
  if (g_job.kind == NetKind::Image) {
    g_job.bytes = reader.bodyBytes();
    if (g_job.used) handChunk(g_job.used);
  }
#endif
  return nullptr;
}

void netTask(void*) {
#if LW_SELF_INSTALL
  if (g_job.kind == NetKind::Verify) {
    g_job.problem = lightweaverSlotHoldsRelease(*g_job.release) ? nullptr : "the stored card software is damaged";
  } else
#endif
  {
    // On the heap and gone before the task is: a deleted task runs no destructors.
    WiFiClientSecure* client = new (std::nothrow) WiFiClientSecure();
    g_job.problem = client ? talk(*client) : "the card is short of memory";
    if (client) {
      client->stop();
      client->setCACertBundle(nullptr);
      delete client;
    }
  }
  g_job.state.store(NetFinished, std::memory_order_release);
  vTaskDelete(nullptr);
}

bool runJob() {
  static bool hooked = false;
  if (!hooked) hooked = mbedtls_platform_set_calloc_free(tlsCalloc, heap_caps_free) == 0;
  g_job.state.store(NetRunning, std::memory_order_release);
  if (xTaskCreatePinnedToCore(netTask, "lw-check", kTaskStackBytes, nullptr, 1, nullptr, 0) == pdPASS) return true;
  clearJob();
  return false;
}

// ---- The card, as the engine sees it ------------------------------------------

class CardPort final : public DailyCheckPort {
 public:
  char token[kDailyCheckTokenChars + 1] = {};

  uint32_t nowMs() override { return millis(); }
  bool online() override {
    return WiFi.status() == WL_CONNECTED && WiFi.localIP() != IPAddress(0, 0, 0, 0);
  }
  bool personBusy() override { look(); return busy_; }
  bool ready() override {
    look();
    return ready_ && g_job.state.load(std::memory_order_acquire) == NetFree;
  }
  bool onTrial() override { return lightweaverFirmwareTrialActive(); }

  bool saveRecord(const DailyCheckRecord& record) override {
    Preferences prefs;
    if (!prefs.begin(kNamespace, false)) return false;
    const bool saved = prefs.putBytes(kRecordKey, &record, sizeof(record)) == sizeof(record);
    prefs.end();
    return saved;
  }

  bool startAsk(const char* staged, const DailyCheckRecord& record) override {
    JsonDocument ask(lwPsramJsonAllocator());
    if (!addAnswer(ask, "status", lightweaverStatusBody()) ||
        !addAnswer(ask, "info", lightweaverFirmwareInfoBody()) ||
        !dailyCheckFinishAsk(ask, runtimeCardId().c_str(), staged, record)) return false;
    const size_t length = measureJson(ask);
    g_job.ask = static_cast<char*>(heap_caps_malloc(length + 1, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT));
    if (!g_job.ask) return false;
    g_job.askBytes = serializeJson(ask, g_job.ask, length + 1);
    if (g_job.askBytes != length) { clearJob(); return false; }
    return startBody(kDailyCheckAskPath, kDailyCheckAnswerMaxBytes, true);
  }

  bool startGet(const char* path, size_t maxBytes) override { return startBody(path, maxBytes, true); }

  DailyCheckJob pollJob() override {
    if (g_job.state.load(std::memory_order_acquire) != NetFinished)
      return {DailyCheckJobState::Running, nullptr, 0, 0, nullptr};
    if (g_job.problem) return {DailyCheckJobState::Failed, nullptr, 0, 0, g_job.problem};
    return {DailyCheckJobState::Done, g_job.out, g_job.bytes, g_job.epoch, nullptr};
  }

  void endJob() override {
    const uint8_t state = g_job.state.load(std::memory_order_acquire);
    if (state == NetFinished) {
      clearJob();
    } else if (state == NetRunning) {
      g_job.left = true;
      g_job.cancel.store(true);
    }
    preparingSince_ = 0;
#if LW_SELF_INSTALL
    stopSoftware();
#endif
  }

  void readAnswer(const uint8_t* body, size_t bytes, DailyCheckAnswer& answer) override {
    dailyCheckReadAnswer(body, bytes, lwPsramJsonAllocator(), answer);
  }

  // ---- Staging

  bool stagedOffer(DailyCheckOffer& offer) override {
    fs::FS* fs = lightweaverConfigFilesystem();
    return fs && CardStaging(*fs).load(offer);
  }
  void clearStaged() override {
    fs::FS* fs = lightweaverConfigFilesystem();
    if (!fs || !fs->exists(DAILY_CHECK_DIR)) return;
    CardStaging staging(*fs);
    staging.clear();
    staging.clearPrevious();
  }
  DailyCheckOutcome beginStaging(const DailyCheckOffer& offer, const char*& reason) override {
    fs::FS* fs = lightweaverConfigFilesystem();
    if (!fs) { reason = "the card's storage is not ready"; return DailyCheckOutcome::Retry; }
    clearStaged();
    // Staged, and once more where it will live; plus the project of now, kept
    // until the new one has run.
    size_t needed = 2 * room(offer.config.bytes) + room(runtimeStoredProjectJson().length());
    for (uint8_t i = 0; i < offer.fileCount; i++) needed += 2 * room(offer.files[i].bytes);
    size_t total = 0, used = 0;
    lightweaverConfigFilesystemUsage(total, used);
    if (total <= used || total - used < needed + CONFIG_FILE_MARGIN_BYTES) {
      reason = "the card has no room for this project";
      return DailyCheckOutcome::Retry;
    }
    return DailyCheckOutcome::Done;
  }
  DailyCheckStep storeItem(const DailyCheckOffer& offer, uint8_t item, const uint8_t* body,
                           size_t bytes, size_t& at) override {
    fs::FS* fs = lightweaverConfigFilesystem();
    if (!fs) return DailyCheckStep::Failed;
    return CardStaging(*fs).write(dailyCheckItemPath(item), body, bytes, dailyCheckItem(offer, item).sha256, at);
  }
  bool finishStaging(const DailyCheckOffer& offer) override {
    fs::FS* fs = lightweaverConfigFilesystem();
    return fs && CardStaging(*fs).finish(offer);
  }

  // ---- The switch

  DailyCheckOutcome prepareSwitch(const DailyCheckOffer& offer, const char*& reason) override {
    fs::FS* fs = lightweaverConfigFilesystem();
    if (!fs) { reason = "the card's storage is not ready"; return DailyCheckOutcome::Retry; }
    // A change of Wi-Fi or a look being saved: a moment, not a refusal.
    if (!runtimeMutationAdmitted(false) || lwInternalHeapLow()) {
      if (!preparingSince_) preparingSince_ = millis() | 1;
      if (millis() - preparingSince_ < 60000) return DailyCheckOutcome::More;
      reason = "the card was not ready for a change";
      return DailyCheckOutcome::Retry;
    }
#if LW_SELF_INSTALL
    if (dailyCheckKind(offer) == DailyCheckKind::Software) return prepareSoftware(*fs, offer, reason);
#endif
    if (dailyCheckKind(offer) != DailyCheckKind::Project) { reason = "this card takes card software only from a person"; return DailyCheckOutcome::Refuse; }
    CardStaging staging(*fs);
    look();
    if (wiringWaits_) { reason = "a wiring change is waiting for a person"; return DailyCheckOutcome::Retry; }
    if (!staging.intact(offer)) { reason = "the waiting project is damaged"; return DailyCheckOutcome::Retry; }
    if (!runtimeKnownGoodProject()) {
      reason = "the card holds no project yet; the first one is loaded by a person";
      return DailyCheckOutcome::Refuse;
    }
    String json;
    if (!readFile(*fs, dailyCheckItemPath(0), json)) { reason = "the card is short of memory"; return DailyCheckOutcome::Retry; }
    bool changes = false;
    String message;
    if (!lightweaverProjectChangesWiring(json, changes, message)) return refuse(message, reason);
    if (changes) { reason = "it changes how the lights are wired, so a person has to look"; return DailyCheckOutcome::Refuse; }
    for (uint8_t i = 0; i < offer.fileCount; i++) {
      if (!lightweaverInstallPositionTable(dailyCheckItemPath(i + 1), DAILY_CHECK_TABLE_TEMP,
                                           offer.files[i].sha256, offer.files[i].bytes, message)) return refuse(message, reason);
    }
    const String now = runtimeStoredProjectJson();
    char hash[65] = {};
    sha256Hex(reinterpret_cast<const uint8_t*>(now.c_str()), now.length(), hash);
    if (!now.length() || !staging.writeAll(DAILY_CHECK_PREVIOUS, reinterpret_cast<const uint8_t*>(now.c_str()),
                                           now.length(), hash)) {
      reason = "the project of now could not be kept";
      return DailyCheckOutcome::Retry;
    }
    return DailyCheckOutcome::Done;
  }

  bool commitSwitch(const DailyCheckOffer& offer, const char*& reason) override {
    String message;
    (void)offer;
#if LW_SELF_INSTALL
    if (dailyCheckKind(offer) == DailyCheckKind::Software) {
      if (lightweaverStartReleaseNext(release_, message)) return true;
      refuse(message, reason);
      return false;
    }
#endif
    fs::FS* fs = lightweaverConfigFilesystem();
    String json;
    if (!fs || !readFile(*fs, dailyCheckItemPath(0), json)) { reason = "the card is short of memory"; return false; }
    if (lightweaverSaveProjectBeforeRestart(json, message)) return true;
    refuse(message, reason);
    return false;
  }

  void restart() override {
    delay(50);
    ESP.restart();
  }

  // ---- After a restart

  bool projectIsRunning(const DailyCheckOffer& offer) override {
    if (dailyCheckKind(offer) != DailyCheckKind::Project) return false;
    const String now = runtimeStoredProjectJson();
    char hash[65] = {};
    sha256Hex(reinterpret_cast<const uint8_t*>(now.c_str()), now.length(), hash);
    return now.length() == offer.config.bytes && strcmp(hash, offer.config.sha256) == 0;
  }
  const char* projectTrouble() override {
    if (lightweaverCrashLoopDetected()) return "the card kept restarting with it";
    if (runtimeSafeModeActive() || !runtimeConfigValid()) return "the card could not start it";
    return runtimeOutputDriverReady() ? nullptr : "the lights could not start with it";
  }
  bool restorePrevious() override {
    fs::FS* fs = lightweaverConfigFilesystem();
    String json, message;
    return fs && readFile(*fs, DAILY_CHECK_PREVIOUS, json) && lightweaverSaveProjectBeforeRestart(json, message);
  }
  const char* runningBuild() override { return LW_BUILD_ID; }
  const char* softwareCameBack(const char* build) override {
    const FirmwareTrialRecord& trial = lightweaverFirmwareTrialRecord();
    return !trial.active && strcmp(trial.failedBuild, build) == 0 ? trial.failedReason : nullptr;
  }

  DailyCheckOutcome stageSoftware(DailyCheckOffer& offer, const char*& reason) override {
#if LW_SELF_INSTALL
    return stageRelease(offer, reason);
#else
    (void)offer;
    reason = "this card takes card software only from a person";
    return DailyCheckOutcome::Refuse;
#endif
  }

 private:
  static size_t room(size_t bytes) { return (bytes / CONFIG_FILE_BLOCK_USABLE_BYTES + 1) * CONFIG_FILE_BLOCK_BYTES; }

  // The questions below read NVS and walk the heap. Four times a second is enough.
  void look() {
    const uint32_t now = millis();
    if (looked_ && now - lookedAt_ < 250) return;
    looked_ = true;
    lookedAt_ = now;
    LightweaverProjectRepository& repository = lightweaverProjectRepository();
    const WiringSafetyStatus wiring = getRuntimeWiringSafetyStatus();
    busy_ = lightweaverFirmwareUpdateActive() || lightweaverHttpFrameStreamActive() ||
        runtimeStudioStreaming() || repository.stagingActive() || wiring.discoveryActive ||
        wiring.candidateState == WIRING_CANDIDATE_BOOTING ||
        wiring.candidateState == WIRING_CANDIDATE_AWAITING_CONFIRMATION ||
        runtimeWiringProbationRemainingMs() > 0;
    // Staged and left alone: asking goes on, a new project waits for it.
    wiringWaits_ = wiring.candidateState != WIRING_CANDIDATE_NONE;
    ready_ = repository.available() && !lightweaverFirmwareBootProbationActive() &&
        heap_caps_get_free_size(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT) >= kMinInternalFree &&
        heap_caps_get_largest_free_block(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT) >= kMinInternalBlock;
  }

  // The engine keeps a pointer for one call only; this holds the text for it.
  DailyCheckOutcome refuse(const String& message, const char*& reason) {
    dailyCheckText(reason_, sizeof(reason_), message.c_str());
    reason = reason_;
    return DailyCheckOutcome::Refuse;
  }

  static bool addAnswer(JsonDocument& ask, const char* name, const String& body) {
    return body.length() && !deserializeJson(ask[name].to<JsonVariant>(), body);
  }

  static bool readFile(fs::FS& fs, const char* path, String& text) {
    File file = fs.open(path, FILE_READ);
    if (!file) return false;
    const size_t size = file.size();
    char* bytes = static_cast<char*>(heap_caps_malloc(size + 1, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT));
    const bool read = bytes && file.read(reinterpret_cast<uint8_t*>(bytes), size) == size;
    file.close();
    if (read) {
      bytes[size] = 0;
      text = bytes;
    }
    if (bytes) heap_caps_free(bytes);
    return read && size && text.length() == size;
  }

  bool startBody(const char* path, size_t maxBytes, bool withToken) {
    g_job.kind = NetKind::Body;
    snprintf(g_job.path, sizeof(g_job.path), "%s", path);
    if (withToken) memcpy(g_job.token, token, sizeof(g_job.token));
    g_job.out = static_cast<uint8_t*>(heap_caps_malloc(maxBytes + 1, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT));
    g_job.maxBytes = maxBytes;
    if (!g_job.out) { clearJob(); return false; }
    return runJob();
  }

#if LW_SELF_INSTALL
  // ---- Card software: ticket, signature and image, in turns of the loop.

  enum class Soft : uint8_t { Start, Manifest, Ticket, Signature, Image, Verify };

  void stopSoftware() {
    // Ends the write without touching the slot: what is in it is checked by
    // reading it back, not by this handle.
    if (ota_) esp_ota_abort(ota_);
    ota_ = 0;
    soft_ = Soft::Start;
    chunkAt_ = 0;
    reading_ = 0;
    written_ = 0;
  }

  static bool readManifestItem(JsonVariantConst source, DailyCheckItem& item, size_t maxBytes) {
    const char* url = source["url"] | "";
    const char* sha = source["sha256"] | "";
    item.bytes = source["size"] | 0U;
    if (!dailyCheckPath(url, "/firmware/") || !dailyCheckHex(sha, 64) || !item.bytes || item.bytes > maxBytes) return false;
    dailyCheckText(item.url, sizeof(item.url), url);
    dailyCheckText(item.sha256, sizeof(item.sha256), sha);
    return true;
  }

  // A finished small download: checked, and kept in the staging place.
  bool keepItem(const DailyCheckOffer& offer, uint8_t item, const char*& reason) {
    fs::FS* fs = lightweaverConfigFilesystem();
    const DailyCheckItem& wanted = dailyCheckItem(offer, item);
    const bool kept = fs && g_job.bytes == wanted.bytes &&
        CardStaging(*fs).writeAll(dailyCheckItemPath(item), g_job.out, g_job.bytes, wanted.sha256);
    clearJob();
    if (!kept) reason = "the signed release could not be read whole";
    return kept;
  }

  DailyCheckOutcome checkRelease(fs::FS& fs, const DailyCheckOffer& offer, const char*& reason) {
    String ticket, signature, error;
    if (!readFile(fs, dailyCheckItemPath(0), ticket) || !readFile(fs, dailyCheckItemPath(1), signature)) {
      reason = "the signed release could not be read";
      return DailyCheckOutcome::Retry;
    }
    signature.trim();
    if (!lightweaverCheckSignedRelease(reinterpret_cast<const uint8_t*>(ticket.c_str()), ticket.length(),
                                       signature.c_str(), offer.buildId, release_, error)) return refuse(error, reason);
    if (release_.buildNumber != offer.build) { reason = "the signed release is another build than the one offered"; return DailyCheckOutcome::Refuse; }
    if (lightweaverFirmwareTrialRefuses(offer.buildId)) { reason = "this version came back twice on this card"; return DailyCheckOutcome::Refuse; }
    return DailyCheckOutcome::Done;
  }

  DailyCheckOutcome stageRelease(DailyCheckOffer& offer, const char*& reason) {
    if (soft_ == Soft::Start) {
      clearStaged();
      if (!startBody(kDailyCheckManifestPath, 65536, false)) { reason = "the download could not start"; return DailyCheckOutcome::Retry; }
      soft_ = Soft::Manifest;
      return DailyCheckOutcome::More;
    }
    if (soft_ == Soft::Image) return writeImage(offer, reason);
    const DailyCheckJob job = pollJob();
    if (job.state == DailyCheckJobState::Running) return DailyCheckOutcome::More;
    if (job.state == DailyCheckJobState::Failed) { reason = job.problem; return DailyCheckOutcome::Retry; }
    switch (soft_) {
      case Soft::Manifest: {
        JsonDocument manifest(lwPsramJsonAllocator());
        const bool parsed = !deserializeJson(manifest, reinterpret_cast<const char*>(job.body), job.bytes);
        clearJob();
        const char* buildId = manifest["buildId"] | "";
        if (!parsed || !dailyCheckHex(buildId, 40) || (manifest["buildNumber"] | 0U) != offer.build) {
          reason = "the website has another card software than the one offered";
          return DailyCheckOutcome::Retry;
        }
        dailyCheckText(offer.buildId, sizeof(offer.buildId), buildId);
        dailyCheckText(offer.version, sizeof(offer.version), manifest["firmwareVersion"] | "");
        const esp_partition_t* slot = esp_ota_get_next_update_partition(nullptr);
        JsonVariantConst update = manifest["update"];
        if (!slot || !readManifestItem(update["ticket"], offer.config, LW_FIRMWARE_UPDATE_TICKET_MAX_BYTES) ||
            !readManifestItem(update["signature"], offer.files[0], 256) ||
            !readManifestItem(update["image"], offer.files[1], slot->size)) {
          reason = "the website's release list is not complete";
          return DailyCheckOutcome::Retry;
        }
        // files[1] only describes the image: it lives in the slot, not on LittleFS.
        offer.fileCount = 1;
        if (!startBody(offer.config.url, offer.config.bytes, false)) { reason = "the download could not start"; return DailyCheckOutcome::Retry; }
        soft_ = Soft::Ticket;
        return DailyCheckOutcome::More;
      }
      case Soft::Ticket:
        if (!keepItem(offer, 0, reason)) return DailyCheckOutcome::Retry;
        if (!startBody(offer.files[0].url, offer.files[0].bytes, false)) { reason = "the download could not start"; return DailyCheckOutcome::Retry; }
        soft_ = Soft::Signature;
        return DailyCheckOutcome::More;
      case Soft::Signature: {
        if (!keepItem(offer, 1, reason)) return DailyCheckOutcome::Retry;
        fs::FS* fs = lightweaverConfigFilesystem();
        if (!fs) { reason = "the card's storage is not ready"; return DailyCheckOutcome::Retry; }
        // Everything the ticket can say no to, before a byte of the slot changes.
        const DailyCheckOutcome checked = checkRelease(*fs, offer, reason);
        if (checked != DailyCheckOutcome::Done) return checked;
        if (release_.imageSize != offer.files[1].bytes || release_.imageSha256 != offer.files[1].sha256) {
          reason = "the release list and the signed release differ";
          return DailyCheckOutcome::Retry;
        }
        if (esp_ota_begin(esp_ota_get_next_update_partition(nullptr), OTA_WITH_SEQUENTIAL_WRITES, &ota_) != ESP_OK) {
          ota_ = 0;
          reason = "the unused slot could not be opened";
          return DailyCheckOutcome::Retry;
        }
        g_job.kind = NetKind::Image;
        snprintf(g_job.path, sizeof(g_job.path), "%s", offer.files[1].url);
        g_job.maxBytes = offer.files[1].bytes;
        bool room = true;
        for (uint8_t i = 0; i < 2; i++) {
          g_job.chunks[i] = static_cast<uint8_t*>(heap_caps_malloc(NetJob::kChunkBytes, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT));
          room = room && g_job.chunks[i];
        }
        if (!room) { clearJob(); reason = "the card is short of memory"; return DailyCheckOutcome::Retry; }
        if (!runJob()) { reason = "the download could not start"; return DailyCheckOutcome::Retry; }
        chunkAt_ = written_ = 0;
        reading_ = 0;
        soft_ = Soft::Image;
        return DailyCheckOutcome::More;
      }
      case Soft::Verify:
        clearJob();
        soft_ = Soft::Start;
        return DailyCheckOutcome::Done;
      default:
        reason = "the download lost its place";
        return DailyCheckOutcome::Retry;
    }
  }

  // One flash block, then a pause: a block being erased holds both cores, and
  // the lights should still move.
  DailyCheckOutcome writeImage(const DailyCheckOffer& offer, const char*& reason) {
    if (millis() - wroteAt_ < 40) return DailyCheckOutcome::More;
    // Asked before looking for bytes: once finished, no more will come.
    const DailyCheckJob job = pollJob();
    const size_t filled = g_job.filled[reading_].load(std::memory_order_acquire);
    if (filled) {
      const size_t part = filled - chunkAt_ < DAILY_CHECK_STEP_BYTES ? filled - chunkAt_ : DAILY_CHECK_STEP_BYTES;
      wroteAt_ = millis();
      if (written_ + part > offer.files[1].bytes ||
          esp_ota_write(ota_, g_job.chunks[reading_] + chunkAt_, part) != ESP_OK) {
        reason = "the unused slot could not be written";
        return DailyCheckOutcome::Retry;
      }
      written_ += part;
      chunkAt_ += part;
      if (chunkAt_ == filled) {
        chunkAt_ = 0;
        g_job.filled[reading_].store(0, std::memory_order_release);
        reading_ ^= 1;
      }
      return DailyCheckOutcome::More;
    }
    if (job.state == DailyCheckJobState::Running) return DailyCheckOutcome::More;
    if (job.state == DailyCheckJobState::Failed) { reason = job.problem; return DailyCheckOutcome::Retry; }
    clearJob();
    const bool whole = written_ == offer.files[1].bytes;
    stopSoftware();
    if (!whole || !startVerify()) { reason = "the stored card software could not be checked"; return DailyCheckOutcome::Retry; }
    soft_ = Soft::Verify;
    return DailyCheckOutcome::More;
  }

  bool startVerify() {
    g_job.kind = NetKind::Verify;
    g_job.release = &release_;
    return runJob();
  }

  // Before the switch: ticket and image once more, from what lies there now.
  DailyCheckOutcome prepareSoftware(fs::FS& fs, const DailyCheckOffer& offer, const char*& reason) {
    if (soft_ != Soft::Verify) {
      if (!CardStaging(fs).intact(offer)) { reason = "the signed release is damaged"; return DailyCheckOutcome::Retry; }
      const DailyCheckOutcome checked = checkRelease(fs, offer, reason);
      if (checked != DailyCheckOutcome::Done) return checked;
      if (!startVerify()) { reason = "the stored card software could not be checked"; return DailyCheckOutcome::Retry; }
      soft_ = Soft::Verify;
      return DailyCheckOutcome::More;
    }
    const DailyCheckJob job = pollJob();
    if (job.state == DailyCheckJobState::Running) return DailyCheckOutcome::More;
    if (job.state == DailyCheckJobState::Failed) { reason = job.problem; return DailyCheckOutcome::Retry; }
    return DailyCheckOutcome::Done;
  }

  Soft soft_ = Soft::Start;
  esp_ota_handle_t ota_ = 0;
  uint8_t reading_ = 0;
  size_t chunkAt_ = 0;
  size_t written_ = 0;
  uint32_t wroteAt_ = 0;
  LightweaverSignedRelease release_;
#endif

  bool looked_ = false;
  bool busy_ = false;
  bool ready_ = false;
  bool wiringWaits_ = false;
  uint32_t lookedAt_ = 0;
  uint32_t preparingSince_ = 0;
  char reason_[97] = {};
};

struct Service {
  CardPort port;
  DailyCheckEngine engine{port};
};
Service* g_service = nullptr;   // in PSRAM
bool g_started = false;

void start() {
  g_started = true;
  g_service = lwNewLarge<Service>();
  if (!g_service) return;
  DailyCheckRecord record;
  dailyCheckClear(record);
  Preferences prefs;
  if (prefs.begin(kNamespace, true)) {
    if (prefs.isKey(kTokenKey)) {
      const String stored = prefs.getString(kTokenKey, "");
      if (dailyCheckToken(stored.c_str())) snprintf(g_service->port.token, sizeof(g_service->port.token), "%s", stored.c_str());
    }
    if (prefs.isKey(kRecordKey) && prefs.getBytesLength(kRecordKey) == sizeof(record)) {
      prefs.getBytes(kRecordKey, &record, sizeof(record));
    }
    prefs.end();
  }
  g_service->engine.begin(g_service->port.token[0] != 0, record);
  // A restart the card made itself mostly follows a person's save: they may
  // still be there. After a pulled plug nobody is assumed.
  if (esp_reset_reason() == ESP_RST_SW) g_service->engine.personUsedPiece();
}

}  // namespace

void handleLightweaverDailyCheck() {
  if (!g_started) start();
  if (g_job.left && g_job.state.load(std::memory_order_acquire) == NetFinished) clearJob();
  if (g_service) g_service->engine.turn();
}

LightweaverDailyCheckLink lightweaverDailyCheckSetToken(const char* token, bool on, String& message) {
  if (on && !dailyCheckToken(token)) {
    message = "the token must be 43 characters of base64url";
    return LightweaverDailyCheckLink::BadToken;
  }
  if (!g_started) start();
  Preferences prefs;
  bool stored = g_service && prefs.begin(kNamespace, false);
  if (stored) {
    stored = on ? prefs.putString(kTokenKey, token) == kDailyCheckTokenChars
                : !prefs.isKey(kTokenKey) || prefs.remove(kTokenKey);
    prefs.end();
  }
  if (!stored) {
    message = "the card could not keep this";
    return LightweaverDailyCheckLink::NotStored;
  }
  memset(g_service->port.token, 0, sizeof(g_service->port.token));
  if (on) memcpy(g_service->port.token, token, kDailyCheckTokenChars);
  g_service->engine.setLinked(on);
  message = on ? "this card now asks once a day" : "this card no longer asks";
  return LightweaverDailyCheckLink::Saved;
}

void lightweaverDailyCheckReport(JsonObject doc, bool withState) {
  doc["capabilities"]["dailyCheck"] = kDailyCheckVersion;
#if LW_SELF_INSTALL
  doc["capabilities"]["selfInstall"] = 1;
#endif
  if (!withState) return;
  JsonObject state = doc["dailyCheck"].to<JsonObject>();
  const bool on = g_service && g_service->engine.linked();
  state["on"] = on;
  // Seconds ago and seconds ahead: the card has no clock to tell the time by.
  if (on && g_service->engine.asked()) state["lastAt"] = g_service->engine.lastAskAgoS();
  else state["lastAt"] = nullptr;
  state["lastResult"] = on ? g_service->engine.lastResult() : "";
  if (on) state["nextInS"] = g_service->engine.nextInS();
  else state["nextInS"] = nullptr;
}

void lightweaverDailyCheckPersonUsedPiece() {
  if (g_service) g_service->engine.personUsedPiece();
}

void lightweaverDailyCheckPersonTakesOver() {
  if (g_service) g_service->engine.personTakesOver();
}

#else
void handleLightweaverDailyCheck() {}
LightweaverDailyCheckLink lightweaverDailyCheckSetToken(const char*, bool, String&) {
  return LightweaverDailyCheckLink::NotStored;
}
void lightweaverDailyCheckReport(JsonObject, bool) {}
void lightweaverDailyCheckPersonUsedPiece() {}
void lightweaverDailyCheckPersonTakesOver() {}
#endif
