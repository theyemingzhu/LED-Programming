#pragma once

// The daily check, step by step. One turn() for each pass of the loop, and no
// turn waits for anything: the network is a job somebody else runs, and flash is
// written one block at a time.
//
//   idle -> asking -> (an offer) staging -> asking again, now with "staged"
//        -> (a moment) waiting -> switching -> restart -> proving -> idle
//
// Everything the card does for real is behind DailyCheckPort, so
// tests/daily-check.cpp can run whole nights, with a website that lies, a
// network that cuts and a plug that is pulled.

#include "LightweaverDailyCheckPolicy.h"
#include "LightweaverDailyCheckStaging.h"

namespace lightweaver {

enum class DailyCheckJobState : uint8_t { Running, Done, Failed };

struct DailyCheckJob {
  DailyCheckJobState state;
  const uint8_t* body;       // valid until endJob()
  size_t bytes;
  uint32_t dateEpoch;
  const char* problem;       // Failed only
};

enum class DailyCheckOutcome : uint8_t {
  More,      // call again on the next turn
  Done,
  Retry,     // the network's fault, or the room's: worth another try
  Refuse,    // this offer will never be right for this card
};

class DailyCheckPort {
 public:
  virtual ~DailyCheckPort() = default;
  virtual uint32_t nowMs() = 0;
  virtual bool online() = 0;
  // A person's own update, save, Live or wiring test is going on.
  virtual bool personBusy() = 0;
  // Room for a secure connection, storage up, no other job still ending.
  virtual bool ready() = 0;
  // A new card software version is in its first half hour: ask, but change nothing.
  virtual bool onTrial() = 0;

  virtual bool saveRecord(const DailyCheckRecord& record) = 0;

  virtual bool startAsk(const char* staged, const DailyCheckRecord& record) = 0;
  virtual bool startGet(const char* path, size_t maxBytes) = 0;
  virtual DailyCheckJob pollJob() = 0;
  virtual void endJob() = 0;            // also stops one that still runs
  virtual void readAnswer(const uint8_t* body, size_t bytes, DailyCheckAnswer& answer) = 0;

  // Project staging.
  virtual bool stagedOffer(DailyCheckOffer& offer) = 0;
  virtual void clearStaged() = 0;
  virtual DailyCheckOutcome beginStaging(const DailyCheckOffer& offer, const char*& reason) = 0;
  virtual DailyCheckStep storeItem(const DailyCheckOffer& offer, uint8_t item, const uint8_t* body,
                                   size_t bytes, size_t& at) = 0;
  virtual bool finishStaging(const DailyCheckOffer& offer) = 0;
  // Card software: the whole download, in turns. Fills buildId and version.
  virtual DailyCheckOutcome stageSoftware(DailyCheckOffer& offer, const char*& reason) = 0;

  // Everything that can still say no, before anything is changed.
  virtual DailyCheckOutcome prepareSwitch(const DailyCheckOffer& offer, const char*& reason) = 0;
  // The change itself. False: nothing changed.
  virtual bool commitSwitch(const DailyCheckOffer& offer, const char*& reason) = 0;
  virtual void restart() = 0;

  // After a restart.
  virtual bool projectIsRunning(const DailyCheckOffer& offer) = 0;   // byte for byte the staged one
  virtual const char* projectTrouble() = 0;                          // nullptr when it runs well
  virtual bool restorePrevious() = 0;
  virtual const char* runningBuild() = 0;
  virtual const char* softwareCameBack(const char* build) = 0;       // why, or nullptr
};

enum class DailyCheckPhase : uint8_t { Idle, Asking, Fetching, Storing, Software, Preparing, Restarting };

class DailyCheckEngine {
 public:
  explicit DailyCheckEngine(DailyCheckPort& port) : port_(port) {}

  // Once, after the card has started. `record` is what storage held, or
  // anything unreadable.
  void begin(bool linked, const DailyCheckRecord& record) {
    now_ = port_.nowMs();
    begun_ = true;
    linked_ = linked;
    record_ = record;
    if (!dailyCheckReadable(record_)) dailyCheckClear(record_);
    savedAt_ = now_;
    bootAt_ = now_;
    dueAt_ = now_ + kDailyCheckFirstMs;
    haveStaged_ = port_.stagedOffer(staged_);
    settleLastSwitch();
    // Also what a pulled plug left half written, or half cleared away.
    if ((!linked_ || !haveStaged_) && !proving()) dropStaged();
  }

  // The link was made or taken away on the local network.
  void setLinked(bool linked) {
    now_ = port_.nowMs();
    stopWork();
    linked_ = linked;
    lastResult_ = "";
    asked_ = false;
    tries_ = 0;
    // What happened under another link is not this one's business.
    if (dailyCheckToTell(record_)) { record_.told = 1; save(); }
    if (!proving()) dropStaged();
    if (!linked) return;
    const uint32_t soon = now_ + kDailyCheckNewLinkMs;
    if (static_cast<int32_t>(dueAt_ - soon) > 0) dueAt_ = soon;
  }

  void personUsedPiece() { lastUsedAt_ = port_.nowMs(); everUsed_ = true; }
  // A person's own update takes the slot, or their save takes the project.
  void personTakesOver() {
    if (phase_ == DailyCheckPhase::Restarting) return;
    now_ = port_.nowMs();
    if (phase_ != DailyCheckPhase::Idle) { stopWork(); later(kDailyCheckYieldMs / 1000); }
    if (haveStaged_ && dailyCheckKind(staged_) == DailyCheckKind::Software) dropStaged();
  }

  bool linked() const { return linked_; }
  bool asked() const { return asked_; }
  uint32_t lastAskAgoS() const { return (port_.nowMs() - askedAt_) / 1000; }
  const char* lastResult() const { return lastResult_; }
  uint32_t nextInS() const {
    const uint32_t now = port_.nowMs();
    return dailyCheckReached(now, dueAt_) ? 0 : (dueAt_ - now) / 1000;
  }
  const char* stagedId() const { return haveStaged_ ? staged_.id : ""; }
  bool switchArmed() const { return switchArmed_; }
  DailyCheckPhase phase() const { return phase_; }
  const DailyCheckRecord& record() const { return record_; }

  void turn() {
    if (!begun_) return;
    now_ = port_.nowMs();
    if (phase_ == DailyCheckPhase::Restarting) { port_.restart(); return; }
    if (proving() && dailyCheckReached(now_, bootAt_ + kDailyCheckProveMs)) {
      record_.result = static_cast<uint8_t>(DailyCheckResult::Installed);
      record_.told = 0;
      save();
      dropStaged();
    }
    if (!linked_ || proving()) return;
    if (phase_ != DailyCheckPhase::Idle && port_.personBusy()) {
      stopWork();
      lastResult_ = "stopped for a person";
      later(kDailyCheckYieldMs / 1000);
      return;
    }
    switch (phase_) {
      case DailyCheckPhase::Idle: idle(); break;
      case DailyCheckPhase::Asking: asking(); break;
      case DailyCheckPhase::Fetching: fetching(); break;
      case DailyCheckPhase::Storing: storing(); break;
      case DailyCheckPhase::Software: software(); break;
      case DailyCheckPhase::Preparing: preparing(); break;
      case DailyCheckPhase::Restarting: break;
    }
  }

 private:
  bool resultIs(DailyCheckResult result) const { return record_.result == static_cast<uint8_t>(result); }
  bool proving() const { return resultIs(DailyCheckResult::Proving); }
  bool lastWas(DailyCheckKind kind) const { return record_.resultKind == static_cast<uint8_t>(kind); }

  // Something is on its way in, so the extra asks of an install night apply.
  bool installing() const { return haveStaged_ || dailyCheckToTell(record_) || tries_ > 0; }

  void save() {
    record_.windowElapsedS += (now_ - savedAt_) / 1000;
    savedAt_ = now_;
    port_.saveRecord(record_);
  }

  void later(uint32_t seconds) { dueAt_ = now_ + seconds * 1000UL; }

  void stopWork() {
    if (phase_ == DailyCheckPhase::Restarting) return;
    if (phase_ != DailyCheckPhase::Idle) port_.endJob();
    if (phase_ == DailyCheckPhase::Fetching || phase_ == DailyCheckPhase::Storing ||
        phase_ == DailyCheckPhase::Software) port_.clearStaged();
    phase_ = DailyCheckPhase::Idle;
  }

  void dropStaged() {
    port_.clearStaged();
    haveStaged_ = switchArmed_ = false;
    dailyCheckClear(staged_);
  }

  // How the switch of before the restart went.
  void settleLastSwitch() {
    if (resultIs(DailyCheckResult::Switching) && lastWas(DailyCheckKind::Project)) {
      if (haveStaged_ && port_.projectIsRunning(staged_)) {
        record_.result = static_cast<uint8_t>(DailyCheckResult::Proving);
      } else {
        // The plug was pulled before the project was written. It is still staged.
        record_.result = static_cast<uint8_t>(DailyCheckResult::None);
      }
      save();
    }
    if (proving() && haveStaged_ && !port_.projectIsRunning(staged_)) {
      // A person saved something else in the meantime. Theirs stays.
      record_.result = static_cast<uint8_t>(DailyCheckResult::Installed);
      record_.told = 0;
      save();
      dropStaged();
    }
    if (proving()) {
      const char* trouble = port_.projectTrouble();
      if (trouble) {
        const bool back = port_.restorePrevious();
        dailyCheckText(record_.reason, sizeof(record_.reason), trouble);
        record_.result = static_cast<uint8_t>(back ? DailyCheckResult::Returned : DailyCheckResult::Failed);
        record_.told = 0;
        save();
        dropStaged();
        if (back) phase_ = DailyCheckPhase::Restarting;
      }
      return;
    }
    if (!lastWas(DailyCheckKind::Software) || !record_.build[0]) return;
    const bool running = std::strcmp(record_.build, port_.runningBuild()) == 0;
    const char* cameBack = running ? nullptr : port_.softwareCameBack(record_.build);
    if (resultIs(DailyCheckResult::Switching) && !running && !cameBack) {
      record_.result = static_cast<uint8_t>(DailyCheckResult::None);  // never started: still staged
      save();
    } else if (resultIs(DailyCheckResult::Switching) && running) {
      record_.result = static_cast<uint8_t>(DailyCheckResult::Installed);
      record_.told = 0;
      save();
      dropStaged();
    } else if (cameBack && (resultIs(DailyCheckResult::Switching) || resultIs(DailyCheckResult::Installed))) {
      dailyCheckText(record_.reason, sizeof(record_.reason), cameBack);
      record_.result = static_cast<uint8_t>(DailyCheckResult::Returned);
      record_.told = 0;
      save();
      dropStaged();
    }
  }

  void idle() {
    if (haveStaged_ && switchArmed_ && dailyCheckReached(now_, switchAt_)) {
      if (port_.personBusy() || !port_.ready() || port_.onTrial() ||
          dailyCheckHoldForPerson(now_, switchAt_, everUsed_, lastUsedAt_)) return;
      phase_ = DailyCheckPhase::Preparing;
      return;
    }
    if (!dailyCheckReached(now_, dueAt_) || !port_.online() || port_.personBusy() || !port_.ready()) return;
    uint32_t waitS = 0;
    const bool installAsk = installing();
    if (!dailyCheckAdmit(record_, (now_ - savedAt_) / 1000, installAsk, waitS)) {
      savedAt_ = now_;  // the elapsed time now sits in the record; it is written with the next ask
      lastResult_ = "enough for today";
      later(waitS);
      return;
    }
    askWasInstall_ = installAsk;
    savedAt_ = now_;
    // Not on record means not counted, and an ask that is not counted is not made.
    if (!port_.saveRecord(record_)) { lastResult_ = "storage"; later(kDailyCheckNoAnswerS); return; }
    askedAt_ = now_;
    asked_ = true;
    toldNow_ = dailyCheckToTell(record_);
    if (!port_.startAsk(stagedId(), record_)) { noAnswer("the question could not be sent"); return; }
    phase_ = DailyCheckPhase::Asking;
  }

  void noAnswer(const char* why) {
    phase_ = DailyCheckPhase::Idle;
    lastResult_ = why;
    // A piece that already holds its share of a round must not lose the night
    // to one bad minute.
    later(installing() && record_.installChecks < kDailyCheckMaxInstallPerWindow ? kDailyCheckSoonS
                                                                                : kDailyCheckNoAnswerS);
  }

  void asking() {
    const DailyCheckJob job = port_.pollJob();
    if (job.state == DailyCheckJobState::Running) return;
    if (job.state == DailyCheckJobState::Failed) {
      const char* why = job.problem ? job.problem : "no answer";
      port_.endJob();
      noAnswer(why);
      return;
    }
    port_.readAnswer(job.body, job.bytes, answer_);
    const uint32_t epoch = job.dateEpoch;
    port_.endJob();
    phase_ = DailyCheckPhase::Idle;
    if (!answer_.valid) { noAnswer("the answer could not be read"); return; }

    bool changed = dailyCheckNoteEpoch(record_, epoch, askWasInstall_);
    if (toldNow_) { record_.told = 1; changed = true; }
    if (changed) save();
    lastResult_ = "ok";
    nextInS_ = answer_.nextInS;
    later(nextInS_);

    if (!answer_.hasOffer) {
      tries_ = 0;
      if (haveStaged_) dropStaged();
      switchArmed_ = false;
      return;
    }
    if (haveStaged_ && std::strcmp(staged_.id, answer_.offer.id) == 0) {
      switchArmed_ = answer_.hasSwitch;
      switchAt_ = now_ + answer_.switchInS * 1000UL;
      return;
    }
    if (haveStaged_) dropStaged();
    // While a new version is on trial its way back sits in the other slot, and
    // a new project would blur what went wrong.
    if (port_.onTrial()) { if (nextInS_ > 1800) later(1800); return; }
    if (std::strcmp(record_.offer, answer_.offer.id) == 0 && alreadySettled()) return;
    if (std::strcmp(triesFor_, answer_.offer.id) != 0) {
      dailyCheckText(triesFor_, sizeof(triesFor_), answer_.offer.id);
      tries_ = 0;
    }
    work_ = answer_.offer;
    if (!answer_.offerValid) { refuse(answer_.offerProblem); return; }
    if (dailyCheckKind(work_) == DailyCheckKind::Software) {
      phase_ = DailyCheckPhase::Software;
      return;
    }
    const char* reason = "";
    const DailyCheckOutcome room = port_.beginStaging(work_, reason);
    if (room == DailyCheckOutcome::Refuse) { refuse(reason); return; }
    if (room != DailyCheckOutcome::Done) { retry(reason); return; }
    item_ = 0;
    fetch();
  }

  // An offer this card already took, refused, or had to give back.
  bool alreadySettled() const {
    return resultIs(DailyCheckResult::Installed) || resultIs(DailyCheckResult::Refused) ||
        (resultIs(DailyCheckResult::Returned) && lastWas(DailyCheckKind::Project));
  }

  void fetch() {
    const DailyCheckItem& wanted = dailyCheckItem(work_, item_);
    if (!port_.startGet(wanted.url, wanted.bytes)) { retry("the download could not start"); return; }
    phase_ = DailyCheckPhase::Fetching;
  }

  void fetching() {
    const DailyCheckJob job = port_.pollJob();
    if (job.state == DailyCheckJobState::Running) return;
    if (job.state == DailyCheckJobState::Failed) {
      const char* why = job.problem ? job.problem : "the download failed";
      port_.endJob();
      retry(why);
      return;
    }
    if (job.bytes != dailyCheckItem(work_, item_).bytes) {
      port_.endJob();
      retry("the download has the wrong size");
      return;
    }
    at_ = 0;
    phase_ = DailyCheckPhase::Storing;
  }

  void storing() {
    const DailyCheckJob job = port_.pollJob();
    const DailyCheckStep step = port_.storeItem(work_, item_, job.body, job.bytes, at_);
    if (step == DailyCheckStep::More) return;
    port_.endJob();
    if (step == DailyCheckStep::Failed) { retry("the download is damaged or could not be kept"); return; }
    if (++item_ <= work_.fileCount) { fetch(); return; }
    finish();
  }

  void software() {
    const char* reason = "";
    switch (port_.stageSoftware(work_, reason)) {
      case DailyCheckOutcome::More: return;
      case DailyCheckOutcome::Done: finish(); return;
      case DailyCheckOutcome::Retry: port_.endJob(); retry(reason); return;
      case DailyCheckOutcome::Refuse: port_.endJob(); refuse(reason); return;
    }
  }

  void finish() {
    if (!port_.finishStaging(work_)) { retry("the download could not be kept"); return; }
    phase_ = DailyCheckPhase::Idle;
    staged_ = work_;
    haveStaged_ = true;
    switchArmed_ = false;
    // tries_ stays: an offer that stages well and then cannot be switched to
    // has to come to an end too.
    lastResult_ = "staged";
    dueAt_ = now_ + kDailyCheckStagedMs;
  }

  void refuse(const char* reason) {
    phase_ = DailyCheckPhase::Idle;
    dailyCheckNote(record_, work_, DailyCheckResult::Refused, reason);
    save();
    dropStaged();
    tries_ = 0;
    lastResult_ = "refused";
    later(kDailyCheckReportS);
  }

  void retry(const char* reason) {
    phase_ = DailyCheckPhase::Idle;
    dropStaged();
    lastResult_ = "failed";
    if (++tries_ < kDailyCheckStageTries) { later(kDailyCheckSoonS); return; }
    tries_ = 0;
    dailyCheckNote(record_, work_, DailyCheckResult::Failed, reason);
    save();
    later(kDailyCheckReportS);
  }

  void preparing() {
    const char* reason = "";
    const DailyCheckOutcome ready = port_.prepareSwitch(staged_, reason);
    if (ready == DailyCheckOutcome::More) return;
    port_.endJob();
    phase_ = DailyCheckPhase::Idle;
    work_ = staged_;
    if (ready == DailyCheckOutcome::Refuse) { refuse(reason); return; }
    if (ready == DailyCheckOutcome::Retry) { retry(reason); return; }
    dailyCheckNote(record_, staged_, DailyCheckResult::Switching, "");
    record_.windowElapsedS += (now_ - savedAt_) / 1000;
    savedAt_ = now_;
    if (!port_.saveRecord(record_)) { retry("the card could not note the switch"); return; }
    if (!port_.commitSwitch(staged_, reason)) { refuse(reason); return; }
    phase_ = DailyCheckPhase::Restarting;
  }

  DailyCheckPort& port_;
  bool begun_ = false;
  bool linked_ = false;
  bool asked_ = false;
  bool everUsed_ = false;
  bool haveStaged_ = false;
  bool switchArmed_ = false;
  bool toldNow_ = false;
  bool askWasInstall_ = false;
  uint8_t tries_ = 0;
  uint8_t item_ = 0;
  DailyCheckPhase phase_ = DailyCheckPhase::Idle;
  uint32_t now_ = 0;
  uint32_t bootAt_ = 0;
  uint32_t dueAt_ = 0;
  uint32_t savedAt_ = 0;
  uint32_t askedAt_ = 0;
  uint32_t switchAt_ = 0;
  uint32_t lastUsedAt_ = 0;
  uint32_t nextInS_ = 0;
  size_t at_ = 0;
  const char* lastResult_ = "";   // always one of this file's or a job's own fixed sentences
  char triesFor_[41] = {};
  DailyCheckRecord record_{};
  DailyCheckOffer staged_{};
  DailyCheckOffer work_{};
  DailyCheckAnswer answer_{};
};

}  // namespace lightweaver
