#include "LightweaverResumeCard.h"

#include <Preferences.h>
#include <esp_system.h>

#include "LightweaverCrashRecorder.h"
#include "LightweaverFirmwareBootHealth.h"
#include "LightweaverResume.h"
#include "LightweaverRuntimeApi.h"
#include "LightweaverStorage.h"

extern RuntimeConfig runtimeConfig;
extern float manualBrightness;

using namespace lightweaver;

namespace {

// Beside the card's name: a project save or a card update leaves it alone, a
// factory reset erases the whole namespace.
constexpr const char* kNamespace = "lightweaver";
constexpr const char* kKey = "resume";

ResumeKeeper keeper;

bool save() {
  uint8_t bytes[kResumeRecordMaxBytes];
  const size_t length = resumeEncode(keeper.now, bytes);
  Preferences prefs;
  if (!prefs.begin(kNamespace, false)) return false;
  const bool ok = prefs.putBytes(kKey, bytes, length) == length;
  prefs.end();
  return ok;
}

void load() {
  uint8_t bytes[kResumeRecordMaxBytes];
  Preferences prefs;
  if (!prefs.begin(kNamespace, true)) return;
  size_t length = prefs.isKey(kKey) ? prefs.getBytesLength(kKey) : 0;
  if (!length || length > sizeof(bytes) || prefs.getBytes(kKey, bytes, length) != length) length = 0;
  prefs.end();
  resumeDecode(bytes, length, keeper.stored);
  keeper.now = keeper.reported = keeper.stored;
}

uint32_t startKey() {
  ResumeStartKey key;
  key.add(runtimeConfig.startupLookId.c_str());
  if (runtimeConfig.playlist.enabled) {
    for (uint8_t i = 0; i < runtimeConfig.playlist.entryCount; i++) {
      key.add(runtimeConfig.playlist.entries[i].patternId.c_str());
    }
  }
  return key.value();
}

const LookConfig* installedLook(const String& id) {
  if (!id.length()) return nullptr;
  for (uint8_t i = 0; i < runtimeConfig.lookCount; i++) {
    if (runtimeConfig.looks[i].id == id) return &runtimeConfig.looks[i];
  }
  return nullptr;
}
const LookConfig* playableLook(const String& id) {
  const LookConfig* look = installedLook(id);
  return look && runtimeCanSelectPatternByIdZ("", id) ? look : nullptr;
}

// A bench setup is not a piece somebody lives with.
bool listening() { return !runtimeConfig.provisionalProject; }

// The brightest part gets the kept brightness and the others keep their share
// of it. Only ever a value the slider itself can set: the project's limit and
// the power limit are applied after this, as always.
void applyZones() {
  const uint16_t level = keeper.now.levels.zones;
  if (level == 0) return;
  float brightest = 0.0f;
  for (uint8_t i = 0; i < runtimeConfig.zoneCount; i++) {
    brightest = max(brightest, runtimeConfig.zones[i].brightness);
  }
  const float wanted = float(level) / 1000.0f;
  for (uint8_t i = 0; i < runtimeConfig.zoneCount; i++) {
    float& brightness = runtimeConfig.zones[i].brightness;
    brightness = brightest > 0.0f ? brightness * wanted / brightest : wanted;
  }
}

}  // namespace

LightweaverResumeStart lightweaverResumeBegin(bool wiringTest) {
  LightweaverResumeStart start;
  load();
  const esp_reset_reason_t reason = esp_reset_reason();
  const bool crashed = reason == ESP_RST_PANIC || reason == ESP_RST_TASK_WDT ||
      reason == ESP_RST_INT_WDT || reason == ESP_RST_WDT;
  const bool recovering = runtimeRecoveryAfterRestartPending();
  ResumeBoot boot;
  boot.blocked = wiringTest || recovering || !listening() || runtimeSafeModeActive() ||
      ((crashed || reason == ESP_RST_BROWNOUT) && lightweaverCrashLoopDetected());
  // The card started itself again: "off" stays off. Everything else is power
  // coming back.
  boot.powerCut = !crashed && reason != ESP_RST_SW;
  boot.startKey = startKey();
  start.use = resumeAtBoot(keeper, boot, millis());
  if (recovering && keeper.now.any) resumeNoteRecovery(keeper, boot.startKey, millis());
  if (!start.use) return start;
  if (keeper.now.look[0]) {
    const LookConfig* look = playableLook(keeper.now.look);
    if (look) start.lookIndex = static_cast<int16_t>(look - &runtimeConfig.looks[0]);
    else resumeLookGone(keeper, millis());
  }
  start.hold = keeper.now.held && start.lookIndex >= 0;
  start.off = keeper.now.off;
  return start;
}

void lightweaverResumeApplyBrightness(const LightweaverResumeStart& start) {
  if (!start.use) return;
  runtimeSetBrightness(float(keeper.now.levels.dial) / 1000.0f);
  applyZones();
  if (keeper.now.levels.look && runtimeCurrentPatternId() == keeper.now.look) {
    LookTuning tuning = runtimeLookTuning();
    tuning.brightnessScale = float(keeper.now.levels.look) / 1000.0f;
    runtimeSetLookTuning(tuning);
  }
}

void lightweaverResumeTick(uint32_t nowMs) {
  // A new card version on probation writes nothing to storage.
  if (!resumeDue(keeper, nowMs) || lightweaverFirmwareBootProbationActive()) return;
  resumeWritten(keeper, save(), nowMs);
}

void lightweaverResumeBeforeRestart() {
  if (lightweaverFirmwareBootProbationActive()) return;
  if (resumeBeforeRestart(keeper, millis())) resumeWritten(keeper, save(), millis());
}

void lightweaverResumeForget() {
  keeper = ResumeKeeper();
  Preferences prefs;
  if (!prefs.begin(kNamespace, false)) return;
  if (prefs.isKey(kKey)) prefs.remove(kKey);
  prefs.end();
}

bool lightweaverResumeKeepThroughSave(bool keep) {
  if (!keeper.now.any || keeper.now.keepOnce == keep) return true;
  keeper.now.keepOnce = keep;
  const bool ok = save();
  resumeWritten(keeper, ok, millis());
  return ok;
}

void lightweaverResumeNoteLook() {
  if (!listening()) return;
  if (runtimePlaylistPlaying()) {
    resumeNotePlaying(keeper, runtimeIsBlackedOut(), startKey(), millis());
    return;
  }
  const LookConfig* look = installedLook(runtimeHeldLookId());
  resumeNoteLook(keeper, look ? look->id.c_str() : "", lightweaverResumeZoneBrightness(),
                 runtimePlaylistConfigured(), runtimeIsBlackedOut(), startKey(), millis());
}

void lightweaverResumeNoteMaster() {
  if (listening()) resumeNoteDial(keeper, manualBrightness, startKey(), millis());
}

void lightweaverResumeNotePower() {
  if (listening()) resumeNotePower(keeper, runtimeIsBlackedOut(), startKey(), millis());
}

void lightweaverResumeNoteRecovery() {
  if (listening()) resumeNoteRecovery(keeper, startKey(), millis());
}

void lightweaverResumeNoteControl(ControlEventType event) {
  if (event == CONTROL_NEXT_LOOK || event == CONTROL_PREVIOUS_LOOK) lightweaverResumeNoteLook();
  else if (event == CONTROL_BLACKOUT) lightweaverResumeNotePower();
  else if (event == CONTROL_BRIGHTER || event == CONTROL_DIMMER) lightweaverResumeNoteMaster();
}

float lightweaverResumeZoneBrightness() {
  if (runtimeConfig.zoneCount == 0) return -1.0f;
  const float first = runtimeConfig.zones[0].brightness;
  for (uint8_t i = 1; i < runtimeConfig.zoneCount; i++) {
    if (fabsf(runtimeConfig.zones[i].brightness - first) > 0.0005f) return -1.0f;
  }
  return first;
}

// One part changed on its own is not the brightness of the piece, so only a
// change that left every part alike is kept.
void lightweaverResumeNoteZoneBrightness(float before) {
  const float value = lightweaverResumeZoneBrightness();
  if (listening() && value >= 0.0f) resumeNoteZones(keeper, before, value, startKey(), millis());
}

void lightweaverResumeNoteLookBrightness(float before, float value) {
  // Playlist: the next Moment brings its own, so there is nothing to keep.
  if (!listening() || runtimePlaylistPlaying()) return;
  // This brightness belongs to one look, so the look is kept with it.
  if (runtimeHeldLookId() != keeper.now.look) lightweaverResumeNoteLook();
  resumeNoteLookLevel(keeper, before, value, startKey(), millis());
}

bool lightweaverResumeTake(const String& look, float brightness, bool held, bool off) {
  if (!listening() || lightweaverFirmwareBootProbationActive()) return false;
  const LookConfig* found = playableLook(look);
  resumeTake(keeper, found ? found->id.c_str() : "", brightness, held && found, off, startKey());
  if (!held && runtimePlaylistConfigured()) {
    runtimePlaylistPlay();
  } else if (found && runtimeSelectPatternById(found->id)) {
    playlistPauseForManualChange();
  }
  runtimeSetBrightness(1.0f);
  applyZones();
  runtimeSetBlackout(off);
  resumeWritten(keeper, !keeper.pending || save(), millis());
  return true;
}

void lightweaverResumeWrite(JsonObject out) {
  out["look"] = keeper.reported.look;
  out["brightness"] = double(resumeBrightness(keeper.reported)) / 1000.0;
  out["state"] = resumeStateName(keeper.reported);
}

void lightweaverResumeReport(JsonDocument& doc) {
  doc["capabilities"]["resumeState"] = kResumeStateVersion;
  if (keeper.reported.any) lightweaverResumeWrite(doc["resume"].to<JsonObject>());
  else doc["resume"] = nullptr;
}
