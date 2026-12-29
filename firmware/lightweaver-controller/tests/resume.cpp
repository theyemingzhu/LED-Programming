#include "../src/LightweaverResume.h"

#include <cassert>
#include <cmath>
#include <cstdio>
#include <cstring>

using namespace lightweaver;

static int writes = 0;
static uint8_t flash[kResumeRecordMaxBytes];
static size_t flashBytes = 0;
constexpr uint32_t KEY = 77;

static void tick(ResumeKeeper& k, uint32_t at, bool ok = true) {
  if (!resumeDue(k, at)) return;
  if (ok) { flashBytes = resumeEncode(k.now, flash); writes++; }
  resumeWritten(k, ok, at);
}
static void restartNow(ResumeKeeper& k, uint32_t at) {
  if (!resumeBeforeRestart(k, at)) return;
  flashBytes = resumeEncode(k.now, flash);
  writes++;
  resumeWritten(k, true, at);
}
static ResumeKeeper boot(bool& use, bool powerCut, uint32_t key = KEY, bool blocked = false) {
  ResumeKeeper k;
  resumeDecode(flash, flashBytes, k.stored);
  k.now = k.reported = k.stored;
  ResumeBoot b;
  b.powerCut = powerCut;
  b.startKey = key;
  b.blocked = blocked;
  use = resumeAtBoot(k, b, 500);
  return k;
}
static void wipe() { flashBytes = 0; writes = 0; }

int main() {
  bool use = false;

  // Nothing chosen yet: the card starts as its project says, and writes nothing.
  ResumeKeeper k = boot(use, true);
  assert(!use && !k.reported.any);
  tick(k, 40000);
  assert(writes == 0);

  // A look is written once, 30 s after the last change.
  resumeNoteLook(k, "aurora", 1.0f, false, false, KEY, 1000);
  resumeNoteLook(k, "lotus", 1.0f, false, false, KEY, 20000);
  tick(k, 49999);
  assert(writes == 0 && !k.reported.any);
  tick(k, 50000);
  tick(k, 90000);
  assert(writes == 1 && !strcmp(k.reported.look, "lotus") && !strcmp(resumeStateName(k.reported), "playing"));
  assert(resumeBrightness(k.reported) == 1000);

  // The same look again, or a change that is put back, writes nothing.
  resumeNoteLook(k, "lotus", 1.0f, false, false, KEY, 100000);
  resumeNoteLook(k, "aurora", 1.0f, false, false, KEY, 101000);
  resumeNoteLook(k, "lotus", 1.0f, false, false, KEY, 102000);
  tick(k, 200000);
  assert(writes == 1);

  // A glow: down to 35 percent and back, also when nobody ever set a brightness.
  resumeNoteZones(k, 0.8f, 0.28f, KEY, 210000);
  assert(resumeBrightness(k.reported) == 1000);  // never reported either
  resumeNoteZones(k, 0.28f, 0.8f, KEY, 210600);
  tick(k, 300000);
  assert(writes == 1 && k.now.levels.zones == 0);

  // The slider, then a glow around the brightness that was set.
  resumeNoteZones(k, 0.8f, 0.4f, KEY, 310000);
  tick(k, 340000);
  assert(writes == 2 && k.stored.levels.zones == 400);
  resumeNoteZones(k, 0.4f, 0.14f, KEY, 350000);
  resumeNoteZones(k, 0.14f, 0.4f, KEY, 350600);
  tick(k, 400000);
  assert(writes == 2);

  // Power goes in the middle of a glow: what was stored is what comes back.
  resumeNoteZones(k, 0.4f, 0.14f, KEY, 410000);
  k = boot(use, true);
  assert(use && k.now.levels.zones == 400 && !strcmp(k.now.look, "lotus"));
  // A restart the card makes itself in the middle of a glow keeps it out too.
  resumeNoteZones(k, 0.4f, 0.14f, KEY, 20000);
  restartNow(k, 20400);
  assert(writes == 2);
  k = boot(use, false);
  assert(k.now.levels.zones == 400);
  // A look chosen a second before that restart is kept.
  resumeNoteLook(k, "tide", 0.4f, false, false, KEY, 20000);
  restartNow(k, 21000);
  assert(writes == 3);
  k = boot(use, false);
  assert(!strcmp(k.now.look, "tide") && k.now.levels.zones == 400);
  // And a brightness that has stood for 5 s.
  resumeNoteZones(k, 0.4f, 0.6f, KEY, 20000);
  restartNow(k, 25000);
  assert(k.stored.levels.zones == 600);

  // A dial being turned for a minute: one write, at the end.
  writes = 0;
  for (uint32_t at = 100000; at < 160000; at += 200) {
    resumeNoteDial(k, 0.2f + float(at - 100000) / 100000.0f, KEY, at);
    tick(k, at);
  }
  assert(writes == 0);
  tick(k, 189800);
  assert(writes == 1);

  // A look with brightnesses of its own ends what the slider said.
  resumeNoteLook(k, "mosaic", -1.0f, false, false, KEY, 200000);
  assert(k.now.levels.zones == 0);
  // Look and brightness in one request: nothing to go back to.
  resumeNoteLook(k, "lotus", 0.5f, false, false, KEY, 210000);
  resumeNoteZones(k, -1.0f, 0.5f, KEY, 210000);
  assert(k.now.levels.zones == 500);
  resumeNoteZones(k, 0.5f, 0.3f, KEY, 220000);
  resumeNoteZones(k, 0.3f, 0.5f, KEY, 230000);
  assert(k.now.levels.zones == 500);

  // The phone player's brightness for one look ends with that look.
  resumeNoteLookLevel(k, 1.0f, 0.3f, KEY, 231000);
  assert(k.now.levels.look == 300);
  resumeNoteLook(k, "aurora", 0.5f, false, false, KEY, 240000);
  assert(k.now.levels.look == 0 && k.now.levels.zones == 500);

  // The three places multiply, and never above what the slider can set.
  ResumeRecord r;
  r.levels.zones = 500; r.levels.dial = 500; r.levels.look = 500;
  assert(resumeBrightness(r) == 125);
  r.levels.zones = r.levels.dial = r.levels.look = kResumeLowest;
  assert(resumeBrightness(r) == kResumeLowest);
  assert(resumeThousandths(7.0f) == 1000 && resumeThousandths(NAN) == 20 && resumeThousandths(-1.0f) == 20);

  // Off: stays off after a restart the card made, on again after a power cut.
  wipe();
  k = ResumeKeeper();
  resumeNoteLook(k, "lotus", 1.0f, false, false, KEY, 0);
  resumeNotePower(k, true, KEY, 1000);
  tick(k, 31000);
  assert(writes == 1);
  k = boot(use, false);
  assert(use && k.now.off && !strcmp(resumeStateName(k.reported), "off"));
  tick(k, 60000);
  assert(writes == 1);
  k = boot(use, true);
  assert(!k.now.off && !strcmp(k.now.look, "lotus"));
  // It is lit now, so the next restart must not darken it.
  tick(k, 30499);
  assert(writes == 1);
  tick(k, 30500);
  assert(writes == 2);
  k = boot(use, false);
  assert(!k.now.off);

  // Off before anyone chose a look is still off.
  wipe();
  k = ResumeKeeper();
  resumeNotePower(k, true, KEY, 0);
  tick(k, 30000);
  k = boot(use, false);
  assert(k.now.off && !k.now.look[0]);

  // A held look keeps the playlist waiting; play lets it go on.
  wipe();
  k = ResumeKeeper();
  resumeNoteLook(k, "lotus", 1.0f, true, false, KEY, 0);
  tick(k, 30000);
  k = boot(use, true);
  assert(k.now.held && !strcmp(resumeStateName(k.reported), "paused"));
  resumeNotePlaying(k, false, KEY, 1000);
  tick(k, 31000);
  k = boot(use, true);
  assert(!k.now.held && !strcmp(resumeStateName(k.reported), "playing"));

  // A project saved with another start look or playlist: that one starts, lit,
  // at the kept brightness.
  resumeNoteLook(k, "lotus", 1.0f, true, false, KEY, 1000);
  resumeNoteZones(k, 1.0f, 0.4f, KEY, 1000);
  resumeNotePower(k, true, KEY, 1000);
  tick(k, 31000);
  k = boot(use, false, KEY + 1);
  assert(use && !k.now.look[0] && !k.now.held && !k.now.off && k.now.levels.zones == 400);
  // The same project saved again keeps everything.
  k = boot(use, false, KEY);
  assert(!strcmp(k.now.look, "lotus") && k.now.held && k.now.off);
  // The daily check says so before it installs: the look stays. Once.
  k.now.keepOnce = true;
  flashBytes = resumeEncode(k.now, flash);
  k = boot(use, false, KEY + 1);
  assert(!strcmp(k.now.look, "lotus") && k.now.held && !k.now.keepOnce);
  tick(k, 31000);
  k = boot(use, false, KEY + 2);
  assert(!k.now.look[0]);
  // The playlist was edited while the card ran: a later choice starts from it.
  wipe();
  k = ResumeKeeper();
  resumeNoteLook(k, "lotus", 1.0f, true, false, KEY, 0);
  resumeNoteZones(k, 1.0f, 0.5f, KEY + 9, 100);
  assert(!k.now.held && !k.now.look[0] && k.now.levels.zones == 500);

  // A look the project cannot play.
  resumeNoteLook(k, "gone", 0.5f, true, false, KEY, 200);
  resumeLookGone(k, 300);
  assert(!k.now.held && !k.now.look[0] && k.now.levels.zones == 500 && !k.reported.look[0]);

  // Blocked (crash loop, wiring test, recovery): not used, and not changed.
  wipe();
  k = ResumeKeeper();
  resumeNoteLook(k, "lotus", 1.0f, false, false, KEY, 0);
  resumeNotePower(k, true, KEY, 0);
  tick(k, 30000);
  k = boot(use, true, KEY + 1, true);
  assert(!use);
  tick(k, 90000);
  assert(writes == 1);
  k = boot(use, false);
  assert(use && k.now.off && !strcmp(k.now.look, "lotus"));
  // Recover lights: the next start is lit, and as bright as the look.
  resumeNoteZones(k, 1.0f, 0.02f, KEY, 1000);
  resumeNoteRecovery(k, KEY, 2000);
  assert(!k.now.off && resumeBrightness(k.now) == 1000 && !strcmp(k.now.look, "lotus"));

  // Storage that refuses is tried again 30 s later, not every pass.
  wipe();
  k = ResumeKeeper();
  resumeNoteLook(k, "lotus", 1.0f, false, false, KEY, 0);
  tick(k, 30000, false);
  assert(!resumeDue(k, 30001) && !resumeDue(k, 59999) && resumeDue(k, 60000));
  assert(!k.reported.any);

  // The card's clock wraps every 49.7 days.
  k = ResumeKeeper();
  resumeNoteLook(k, "lotus", 1.0f, false, false, KEY, 0xFFFFF000U);
  assert(!resumeDue(k, 0xFFFFFFFFU) && !resumeDue(k, 1000) && resumeDue(k, 26000));

  // Another card's record. Kept at once, and it reads back.
  wipe();
  k = ResumeKeeper();
  resumeTake(k, "lotus", 0.45f, true, false, KEY);
  assert(k.pending && k.now.levels.zones == 450 && k.now.held);
  flashBytes = resumeEncode(k.now, flash);
  resumeWritten(k, true, 0);
  resumeTake(k, "lotus", 0.45f, true, false, KEY);
  assert(!k.pending);
  resumeTake(k, "", 1.0f, false, true, KEY);
  assert(k.now.levels.zones == 0 && k.now.off);
  bool held = true, off = true;
  assert(resumeStateFromName("playing", held, off) && !held && !off);
  assert(resumeStateFromName("paused", held, off) && held && !off);
  assert(resumeStateFromName("off", held, off) && !held && off);
  assert(!resumeStateFromName("on", held, off) && !resumeStateFromName(nullptr, held, off));

  // Storage: every damaged byte, a cut record and another version are refused.
  ResumeRecord longest;
  longest.any = true;
  memset(longest.look, 'x', kResumeLookMax);
  longest.levels.zones = 20; longest.off = true; longest.startKey = 0xDEADBEEF;
  uint8_t bytes[kResumeRecordMaxBytes];
  const size_t length = resumeEncode(longest, bytes);
  assert(length <= kResumeRecordMaxBytes);
  ResumeRecord read;
  assert(resumeDecode(bytes, length, read) && resumeSame(read, longest));
  for (size_t i = 0; i < length; i++) {
    bytes[i] ^= 0x10;
    assert(!resumeDecode(bytes, length, read) && !read.any);
    bytes[i] ^= 0x10;
  }
  for (size_t cut = 0; cut < length; cut++) assert(!resumeDecode(bytes, cut, read));
  resumeSetLook(longest, "an-id-that-is-longer-than-any-look-id-the-card-takes-by-a-good-few-letters");
  assert(!longest.look[0]);

  ResumeStartKey a, b, c;
  a.add("ab"); a.add("c");
  b.add("a"); b.add("bc");
  c.add("ab"); c.add("c");
  assert(a.value() != b.value() && a.value() == c.value() && a.value() != 0);
  puts("resume record tests passed");
  return 0;
}
