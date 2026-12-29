// Whole nights of the daily check, on a host.
//
// Runs the shipped engine, schedule, HTTP reader and staging place against a
// website that can lie, a network that can cut, a filesystem and a small
// storage that can lose power at any write, and people who use the piece.

#include <cassert>
#include <cstdio>
#include <functional>
#include <map>
#include <memory>
#include <set>
#include <string>
#include <vector>

#include "LightweaverDailyCheckEngine.h"
#include "LightweaverDailyCheckHttp.h"

using namespace lightweaver;

#define CHECK(condition) do { if (!(condition)) { \
  std::printf("daily-check.cpp:%d failed: %s\n", __LINE__, #condition); std::exit(1); } } while (0)

namespace {

// ---- SHA-256 (FIPS 180-4), so a wrong byte is a wrong hash --------------------
struct Sha {
  uint32_t h[8]; std::string data;
  void init() { data.clear(); }
  void update(const uint8_t* bytes, size_t count) { data.append(reinterpret_cast<const char*>(bytes), count); }
  void hex(char out[65]) {
    static const uint32_t k[64] = {
      0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
      0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
      0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
      0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2};
    static const uint32_t start[8] = {0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19};
    memcpy(h, start, sizeof(h));
    std::string m = data; m += static_cast<char>(0x80);
    while (m.size() % 64 != 56) m += static_cast<char>(0);
    const uint64_t bits = data.size() * 8ULL;
    for (int i = 7; i >= 0; i--) m += static_cast<char>(bits >> (i * 8));
    const auto r = [](uint32_t x, int n) { return (x >> n) | (x << (32 - n)); };
    for (size_t at = 0; at < m.size(); at += 64) {
      uint32_t w[64];
      for (int i = 0; i < 16; i++) { w[i] = 0; for (int b = 0; b < 4; b++) w[i] = (w[i] << 8) | static_cast<uint8_t>(m[at + i * 4 + b]); }
      for (int i = 16; i < 64; i++) w[i] = w[i-16] + (r(w[i-15],7)^r(w[i-15],18)^(w[i-15]>>3)) + w[i-7] + (r(w[i-2],17)^r(w[i-2],19)^(w[i-2]>>10));
      uint32_t v[8]; memcpy(v, h, sizeof(v));
      for (int i = 0; i < 64; i++) {
        const uint32_t t1 = v[7] + (r(v[4],6)^r(v[4],11)^r(v[4],25)) + ((v[4]&v[5])^(~v[4]&v[6])) + k[i] + w[i];
        const uint32_t t2 = (r(v[0],2)^r(v[0],13)^r(v[0],22)) + ((v[0]&v[1])^(v[0]&v[2])^(v[1]&v[2]));
        for (int j = 7; j > 0; j--) v[j] = v[j-1];
        v[4] += t1; v[0] = t1 + t2;
      }
      for (int i = 0; i < 8; i++) h[i] += v[i];
    }
    for (int i = 0; i < 8; i++) std::snprintf(out + i * 8, 9, "%08x", h[i]);
  }
};
std::string sha(const std::string& text) {
  Sha s; s.init(); s.update(reinterpret_cast<const uint8_t*>(text.data()), text.size());
  char out[65] = {}; s.hex(out); return out;
}

// ---- Power, flash, small storage -----------------------------------------------
struct PowerLoss {};
struct Restart {};
struct Power {
  int step = 0, failAt = 0;
  void tick() { if (++step == failAt) throw PowerLoss{}; }
};

struct ModelFs;
struct ModelFile {
  ModelFs* fs = nullptr; std::string path; size_t at = 0;
  explicit operator bool() const { return fs != nullptr; }
  size_t size() const; size_t read(uint8_t* out, size_t count); size_t write(const uint8_t* in, size_t count);
  void close() { fs = nullptr; }
};
struct ModelFs {
  Power* power = nullptr;
  std::map<std::string, std::string> files; std::set<std::string> dirs;
  int corruptWrite = 0;
  bool exists(const char* p) const { return files.count(p) || dirs.count(p); }
  bool mkdir(const char* p) { power->tick(); dirs.insert(p); return true; }
  bool remove(const char* p) { if (!files.count(p)) return false; power->tick(); files.erase(p); return true; }
  bool rename(const char* a, const char* b) { if (!files.count(a)) return false; power->tick(); files[b] = files[a]; files.erase(a); return true; }
  ModelFile open(const char* p, const char* mode) {
    if (mode[0] == 'r') return files.count(p) ? ModelFile{this, p, 0} : ModelFile{};
    power->tick();
    if (mode[0] == 'w') files[p].clear();
    return ModelFile{this, p, 0};
  }
};
size_t ModelFile::size() const { return fs->files[path].size(); }
size_t ModelFile::read(uint8_t* out, size_t count) {
  const std::string& data = fs->files[path]; const size_t n = std::min(count, data.size() - at);
  memcpy(out, data.data() + at, n); at += n; return n;
}
size_t ModelFile::write(const uint8_t* in, size_t count) {
  std::string part(reinterpret_cast<const char*>(in), count);
  if (fs->corruptWrite && --fs->corruptWrite == 0) part[count / 2] ^= 1;
  if (fs->power->step + 1 == fs->power->failAt) fs->files[path] += part.substr(0, count / 2);
  fs->power->tick(); fs->files[path] += part; return count;
}

// ---- The world -------------------------------------------------------------------
uint64_t worldMs = 1798255800000ULL;  // 2026-12-26 03:30 UTC

struct Offer { std::string id, body, table; bool software = false; uint32_t build = 0; };

// What a card says and what the website says back, before it is HTTP.
struct Site {
  std::map<std::string, std::string> pages;   // path -> body
  std::function<std::string(int card, const std::string& staged, const DailyCheckRecord& last)> answer;
  std::function<std::string(const std::string& raw)> spoil = [](const std::string& raw) { return raw; };
  int asks = 0;
  static std::string http(const std::string& body, const char* status = "200 OK") {
    char date[64]; const time_t now = static_cast<time_t>(worldMs / 1000); struct tm parts; gmtime_r(&now, &parts);
    strftime(date, sizeof(date), "%a, %d %b %Y %H:%M:%S GMT", &parts);
    return std::string("HTTP/1.1 ") + status + "\r\nDate: " + date + "\r\nContent-Length: " +
        std::to_string(body.size()) + "\r\nConnection: close\r\n\r\n" + body;
  }
  std::string publish(const Offer& o) {
    if (o.software) return o.id + "|software|" + std::to_string(o.build);
    pages["/api/piece/offer/" + o.id + "/config"] = o.body;
    std::string line = o.id + "|project|" + std::to_string(o.body.size()) + "|" + sha(o.body);
    if (!o.table.empty()) {
      pages["/api/piece/offer/" + o.id + "/file/" + sha(o.table)] = o.table;
      line += "|" + std::to_string(o.table.size()) + "|" + sha(o.table);
    }
    return line;
  }
};
// "next|switch or -|offer line or -". Real JSON is tested in daily-check-json.
std::string say(uint32_t next, const std::string& offer = "-", long switchIn = -1) {
  return std::to_string(next) + "|" + (switchIn < 0 ? std::string("-") : std::to_string(switchIn)) + "|" + offer;
}
std::vector<std::string> split(const std::string& text) {
  std::vector<std::string> parts(1);
  for (char c : text) { if (c == '|') parts.emplace_back(); else parts.back() += c; }
  return parts;
}

class Card;
struct Flash {          // what a power cut leaves
  Power power; ModelFs fs; DailyCheckRecord record{}; int recordWrites = 0;
  std::string project = "old project"; std::string slot; std::string build = "build-old";
  std::string cameBack; std::string cameBackWhy;
  std::set<std::string> tables;
};

class Card final : public DailyCheckPort {
 public:
  Card(int index, Site& website) : number(index), site(website) { flash.fs.power = &flash.power; }

  int number; Site& site; Flash flash;
  bool linked = true, wifi = true, busy = false, trial = false, memory = true;
  uint32_t millisAtBoot = 1000;
  uint64_t bootMs = 0;
  int restarts = 0;
  bool wiringDiffers = false, tooFull = false, saveFails = false, newProjectCrashes = false, selfInstall = false;
  bool newBuildFails = false, spoilStaged = false;
  std::unique_ptr<DailyCheckEngine> engine;

  void start() {
    bootMs = worldMs; job.reset(); softStep = 0;
    engine = std::make_unique<DailyCheckEngine>(*this);
    engine->begin(linked, flash.record);
  }
  // One pass of the loop; a restart or a pulled plug starts the card again.
  void turn() {
    try { if (!engine) start(); engine->turn(); }
    catch (Restart&) { restarts++; engine.reset(); }
    catch (PowerLoss&) { flash.power.failAt = 0; restarts++; engine.reset(); }
  }

  uint32_t nowMs() override { return static_cast<uint32_t>(millisAtBoot + (worldMs - bootMs)); }
  bool online() override { return wifi; }
  bool personBusy() override { return busy; }
  bool ready() override { return memory && !job; }
  bool onTrial() override { return trial; }
  bool saveRecord(const DailyCheckRecord& record) override { flash.power.tick(); flash.record = record; flash.recordWrites++; return true; }

  struct Job { std::string raw, body; uint32_t readyAt; HttpAnswerReader reader; bool read = false; };
  std::unique_ptr<Job> job;
  bool open(const std::string& raw, size_t max) {
    CHECK(!job);
    job.reset(new Job{site.spoil(raw), "", nowMs() + 2000, HttpAnswerReader(max)});
    return true;
  }
  bool startAsk(const char* staged, const DailyCheckRecord& record) override {
    site.asks++; asks.push_back(worldMs);
    if (dailyCheckToTell(record)) told.push_back(std::string(dailyCheckResultName(record.result)) + ":" + record.offer + ":" + record.reason);
    return open(Site::http(site.answer(number, staged, record)), kDailyCheckAnswerMaxBytes);
  }
  bool startGet(const char* path, size_t max) override {
    downloads.push_back(path);
    const auto page = site.pages.find(path);
    return open(page == site.pages.end() ? Site::http("no", "404 Not Found") : Site::http(page->second), max);
  }
  DailyCheckJob pollJob() override {
    CHECK(job);
    if (!job->read && !dailyCheckReached(nowMs(), job->readyAt)) return {DailyCheckJobState::Running, nullptr, 0, 0, nullptr};
    if (!job->read) {
      job->read = true;
      // Seven bytes at a time: no reader may count on tidy pieces.
      for (size_t at = 0; at < job->raw.size() && !job->reader.problem(); at += 7) {
        const std::string part = job->raw.substr(at, 7);
        job->reader.feed(reinterpret_cast<const uint8_t*>(part.data()), part.size(), [&](const uint8_t* b, size_t n) {
          job->body.append(reinterpret_cast<const char*>(b), n); return true; });
      }
      job->reader.close();
    }
    if (job->reader.problem()) return {DailyCheckJobState::Failed, nullptr, 0, 0, job->reader.problem()};
    return {DailyCheckJobState::Done, reinterpret_cast<const uint8_t*>(job->body.data()), job->body.size(), job->reader.dateEpoch(), nullptr};
  }
  void endJob() override { job.reset(); }
  void readAnswer(const uint8_t* body, size_t bytes, DailyCheckAnswer& answer) override {
    memset(&answer, 0, sizeof(answer));
    const auto parts = split(std::string(reinterpret_cast<const char*>(body), bytes));
    if (parts.size() < 3) return;
    answer.valid = true; answer.nextInS = dailyCheckClampNextS(std::stod(parts[0]));
    if (parts[1] != "-") { answer.hasSwitch = true; answer.switchInS = std::stoul(parts[1]); }
    if (parts[2] == "-") return;
    answer.hasOffer = answer.offerValid = true;
    DailyCheckOffer& o = answer.offer;
    dailyCheckText(o.id, sizeof(o.id), parts[2].c_str());
    if (parts[3] == "software") { o.kind = 2; o.build = std::stoul(parts[4]); return; }
    o.kind = 1;
    const auto item = [&](DailyCheckItem& to, const std::string& url, const std::string& size, const std::string& hash) {
      dailyCheckText(to.url, sizeof(to.url), url.c_str()); dailyCheckText(to.sha256, 65, hash.c_str()); to.bytes = std::stoul(size); };
    item(o.config, "/api/piece/offer/" + parts[2] + "/config", parts[4], parts[5]);
    if (parts.size() > 7) { item(o.files[0], "/api/piece/offer/" + parts[2] + "/file/" + parts[7], parts[6], parts[7]); o.fileCount = 1; }
  }

  using Staging = DailyCheckStaging<ModelFs, Sha>;
  Staging staging() { return Staging(flash.fs); }
  bool stagedOffer(DailyCheckOffer& offer) override { return staging().load(offer); }
  void clearStaged() override { staging().clear(); staging().clearPrevious(); softStep = 0; }
  DailyCheckOutcome beginStaging(const DailyCheckOffer&, const char*& reason) override {
    if (tooFull) { reason = "the card has no room for this project"; return DailyCheckOutcome::Retry; }
    staging().clear(); return DailyCheckOutcome::Done;
  }
  DailyCheckStep storeItem(const DailyCheckOffer& offer, uint8_t item, const uint8_t* body, size_t bytes, size_t& at) override {
    return staging().write(dailyCheckItemPath(item), body, bytes, dailyCheckItem(offer, item).sha256, at);
  }
  bool finishStaging(const DailyCheckOffer& offer) override { return staging().finish(offer); }

  int softStep = 0;
  DailyCheckOutcome stageSoftware(DailyCheckOffer& offer, const char*& reason) override {
    if (!selfInstall) { reason = "this card takes card software only from a person"; return DailyCheckOutcome::Refuse; }
    if (flash.cameBack == "build-" + std::to_string(offer.build) && refusals >= 2) { reason = "came back twice"; return DailyCheckOutcome::Refuse; }
    if (++softStep < 20) return DailyCheckOutcome::More;
    softStep = 0;
    dailyCheckText(offer.buildId, sizeof(offer.buildId), ("build-" + std::to_string(offer.build)).c_str());
    flash.slot = offer.buildId;
    for (uint8_t i = 0; i < 1; i++) {  // the signed ticket stands in the first place
      const std::string ticket = "ticket";
      dailyCheckText(offer.config.sha256, 65, sha(ticket).c_str()); offer.config.bytes = ticket.size();
      CHECK(staging().writeAll(dailyCheckItemPath(0), reinterpret_cast<const uint8_t*>(ticket.data()), ticket.size(), offer.config.sha256));
    }
    return DailyCheckOutcome::Done;
  }
  int refusals = 0;

  DailyCheckOutcome prepareSwitch(const DailyCheckOffer& offer, const char*& reason) override {
    if (spoilStaged) flash.fs.files[dailyCheckItemPath(0)][3] ^= 1;
    if (!staging().intact(offer)) { reason = "the staged files changed"; return DailyCheckOutcome::Retry; }
    if (dailyCheckKind(offer) == DailyCheckKind::Software) return flash.slot == offer.buildId ? DailyCheckOutcome::Done : DailyCheckOutcome::Retry;
    if (wiringDiffers) { reason = "it changes how the lights are wired"; return DailyCheckOutcome::Refuse; }
    CHECK(staging().writeAll(DAILY_CHECK_PREVIOUS, reinterpret_cast<const uint8_t*>(flash.project.data()), flash.project.size(), sha(flash.project).c_str()));
    if (offer.fileCount) flash.tables.insert(offer.files[0].sha256);
    return DailyCheckOutcome::Done;
  }
  bool commitSwitch(const DailyCheckOffer& offer, const char*& reason) override {
    if (saveFails) { reason = "the project could not be saved"; return false; }
    flash.power.tick();
    if (dailyCheckKind(offer) == DailyCheckKind::Software) {
      if (newBuildFails) { flash.cameBack = offer.buildId; flash.cameBackWhy = "kept restarting"; refusals++; }
      else flash.build = offer.buildId;
      return true;
    }
    flash.project = flash.fs.files[dailyCheckItemPath(0)];
    flash.power.tick();
    return true;
  }
  void restart() override { throw Restart{}; }
  bool projectIsRunning(const DailyCheckOffer& offer) override { return sha(flash.project) == offer.config.sha256; }
  const char* projectTrouble() override { return newProjectCrashes && flash.project != "old project" ? "it kept restarting" : nullptr; }
  bool restorePrevious() override {
    if (!flash.fs.files.count(DAILY_CHECK_PREVIOUS)) return false;
    flash.project = flash.fs.files[DAILY_CHECK_PREVIOUS]; return true;
  }
  const char* runningBuild() override { return flash.build.c_str(); }
  const char* softwareCameBack(const char* build) override { return flash.cameBack == build ? flash.cameBackWhy.c_str() : nullptr; }

  std::vector<uint64_t> asks; std::vector<std::string> told, downloads;
};

void runAll(std::vector<Card*> cards, double hours, uint32_t stepMs = 1000) {
  const uint64_t until = worldMs + static_cast<uint64_t>(hours * 3600000.0);
  while (worldMs < until) { for (Card* card : cards) card->turn(); worldMs += stepMs; }
}
void run(Card& card, double hours, uint32_t stepMs = 1000) { runAll({&card}, hours, stepMs); }

Offer project(const char* id, size_t size = 9000) {
  std::string body = std::string("{\"id\":\"") + id + "\",";
  while (body.size() < size) body += static_cast<char>('a' + body.size() % 26);
  return {id, body, std::string("LWPOS table ") + id};
}

// The simple website: offers `o` until the card says it is installed.
struct OnePiece {
  Site site; Offer o; std::string line; uint32_t next = 76000; std::set<std::string> done;
  explicit OnePiece(const Offer& offer) : o(offer) {
    line = site.publish(o);
    site.answer = [this](int, const std::string& staged, const DailyCheckRecord& last) {
      if (dailyCheckToTell(last)) done.insert(last.offer);
      if (done.count(o.id)) return say(next);
      return staged == o.id ? say(next, line, 5) : say(next, line);
    };
  }
};

// ---- Tests -------------------------------------------------------------------------

void smallRules() {
  CHECK(dailyCheckClampNextS(1) == 300 && dailyCheckClampNextS(1e12) == 90000 && dailyCheckClampNextS(-5) == 300);
  CHECK(dailyCheckClampNextS(0.0 / 0.0) == 300 && dailyCheckClampNextS(76000) == 76000);
  CHECK(dailyCheckReached(5, 0xFFFFFFF0U) && !dailyCheckReached(0xFFFFFFF0U, 5));
  CHECK(dailyCheckToken("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNO-_"));
  CHECK(!dailyCheckToken("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNO-") && !dailyCheckToken(""));
  CHECK(!dailyCheckToken("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNO\r\n") && !dailyCheckToken(nullptr));
  CHECK(dailyCheckPath("/api/piece/offer/a1/config", kDailyCheckOfferPrefix));
  for (const char* bad : {"https://evil.example/x", "/api/piece/offer/", "/api/piece/offer/../../x", "/api/piece/offer/a//b",
                          "/api/piece/offer/a b", "/api/piece/offer/a\r\nHost: x", "/api/piece/offer/a?b", "//evil/api"})
    CHECK(!dailyCheckPath(bad, kDailyCheckOfferPrefix));
  CHECK(dailyCheckOfferId("v12-9f:3.a") && !dailyCheckOfferId("") && !dailyCheckOfferId("a/b"));
  CHECK(!dailyCheckOfferId("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"));
  char line[12]; dailyCheckText(line, sizeof(line), " two\r\n  lines \"and more");
  CHECK(std::string(line) == "two lines \"");
  CHECK(sha("abc") == "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  CHECK(httpDateEpoch("Sun, 06 Nov 1994 08:49:37 GMT") == 784111777U);
  CHECK(httpDateEpoch("Sat, 26 Dec 2026 03:30:00 GMT") == 1798255800U && httpDateEpoch("Thu, 29 Feb 2028 00:00:00 GMT") == 1835395200U);
  CHECK(httpDateEpoch("nonsense") == 0 && httpDateEpoch("Sun, 06 Xyz 1994 08:49:37 GMT") == 0);
}

struct Read { std::string body; const char* problem; int status; };
Read readHttp(const std::string& raw, size_t piece, size_t max = 1000) {
  HttpAnswerReader reader(max); std::string body;
  for (size_t at = 0; at < raw.size() && !reader.problem(); at += piece) {
    const std::string part = raw.substr(at, piece);
    reader.feed(reinterpret_cast<const uint8_t*>(part.data()), part.size(), [&](const uint8_t* b, size_t n) { body.append(reinterpret_cast<const char*>(b), n); return true; });
  }
  reader.close();
  return {body, reader.problem(), reader.status()};
}
void httpAnswers() {
  const std::string plain = "HTTP/1.1 200 OK\r\ncontent-length: 11\r\n\r\nhello world";
  const std::string chunks = "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nhello\r\n6;x=1\r\n world\r\n0\r\nA: b\r\n\r\n";
  const std::string early = "HTTP/1.1 100 Continue\r\n\r\n" + plain;
  const std::string open = "HTTP/1.1 200 OK\r\nServer: x\r\n\r\nhello world";
  for (size_t piece : {1, 2, 3, 5, 1000})
    for (const std::string& raw : {plain, chunks, early, open}) {
      const Read read = readHttp(raw, piece);
      CHECK(!read.problem && read.body == "hello world" && read.status == 200);
    }
  // Cut anywhere, a counted answer is never taken for a whole one.
  for (const std::string& raw : {plain, chunks})
    for (size_t cut = 0; cut < raw.size(); cut++) CHECK(readHttp(raw.substr(0, cut), 3).problem);
  for (const char* bad : {
      "HTTP/1.1 302 Found\r\nLocation: https://evil.example/\r\nContent-Length: 0\r\n\r\n",
      "HTTP/1.1 401 Unauthorized\r\nContent-Length: 2\r\n\r\nno", "HTTP/1.1 500 X\r\n\r\n", "<html>login to the wifi</html>\r\n\r\n",
      "HTTP/1.1 200 OK\r\nContent-Length: 1001\r\n\r\n", "HTTP/1.1 200 OK\r\nContent-Length: 99999999999999999999\r\n\r\n",
      "HTTP/1.1 200 OK\r\nContent-Length: 3\r\nContent-Length: 4\r\n\r\nabcd", "HTTP/1.1 200 OK\r\nContent-Encoding: gzip\r\n\r\nx",
      "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\nzz\r\n", "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\nFFFFFFFF\r\n"})
    CHECK(readHttp(bad, 4).problem);
  CHECK(readHttp("HTTP/1.1 200 OK\r\n\r\n" + std::string(1001, 'x'), 50).problem);
  CHECK(readHttp("HTTP/1.1 200 OK\r\nX: " + std::string(20000, 'x') + "\r\n\r\n", 50).problem);
}

void quietDays() {
  Site site; site.answer = [](int, const std::string&, const DailyCheckRecord&) { return say(86400); };
  Card card(0, site);
  run(card, 0.04); CHECK(card.asks.empty());      // not in the first minutes
  run(card, 24 * 7);
  CHECK(card.asks.size() == 7);                   // once a day, and not more
  CHECK(card.flash.recordWrites <= 14 && card.restarts == 0);
  CHECK(card.engine->asked() && std::string(card.engine->lastResult()) == "ok");
  // Off means silent.
  card.linked = false; card.engine->setLinked(false); run(card, 48); CHECK(card.asks.size() == 7);
  // On again: soon, not tomorrow.
  card.linked = true; card.engine->setLinked(true); run(card, 0.02); CHECK(card.asks.size() == 8);
  // No Wi-Fi: it waits without counting, and asks when it is back.
  card.wifi = false; run(card, 60); CHECK(card.asks.size() == 8);
  card.wifi = true; run(card, 0.01); CHECK(card.asks.size() == 9);
  // Short of memory: the same.
  card.memory = false; run(card, 30); CHECK(card.asks.size() == 9);
}

void clockWraps() {
  Site site; site.answer = [](int, const std::string&, const DailyCheckRecord&) { return say(80000); };
  Card card(0, site); card.millisAtBoot = 0xFFFFFFFFU - 3600000U;
  run(card, 72);
  CHECK(card.asks.size() == 4);
}

void badAnswers() {
  for (const char* kind : {"garbage", "cut", "refused", "elsewhere", "captive"}) {
    Site site; site.answer = [](int, const std::string&, const DailyCheckRecord&) { return say(76000); };
    const std::string how = kind;
    site.spoil = [how](const std::string& raw) {
      if (how == "garbage") return Site::http("{\"v\":1,\"nextI");
      if (how == "cut") return raw.substr(0, raw.size() - 1);
      if (how == "refused") return Site::http("{}", "401 Unauthorized");
      if (how == "elsewhere") return std::string("HTTP/1.1 301 Moved\r\nLocation: http://x/\r\nContent-Length: 0\r\n\r\n");
      return std::string("<html>welcome to the hotel</html>\n");
    };
    Card card(0, site);
    run(card, 24);
    CHECK(card.asks.size() == 4);                 // every six hours
    CHECK(card.flash.project == "old project" && card.restarts == 0);
  }
}

void oneNight() {
  OnePiece web(project("p1", 40000)); Card card(0, web.site);
  run(card, 2);
  CHECK(card.flash.project == web.o.body && card.restarts == 1 && card.flash.tables.size() == 1);
  CHECK(card.told == std::vector<std::string>{"installed:p1:"});
  CHECK(card.flash.fs.files.empty());             // nothing left behind
  CHECK(card.asks.size() == 3);                   // offered, staged, told after the restart
  CHECK(card.downloads.size() == 2);
  run(card, 30); CHECK(card.told.size() == 1);    // told once
  // The next version, the next night.
  web.o = project("p2"); web.line = web.site.publish(web.o);
  run(card, 30); CHECK(card.flash.project == web.o.body && card.told.back() == "installed:p2:");
}

void damagedDownloads() {
  for (const char* kind : {"flipped", "cut", "gone", "long"}) {
    OnePiece web(project("p1"));
    const std::string path = "/api/piece/offer/p1/config", how = kind;
    if (how == "flipped") web.site.pages[path][500] ^= 1;
    if (how == "gone") web.site.pages.erase(path);
    if (how == "long") web.site.pages[path] += "x";
    if (how == "cut") web.site.spoil = [](const std::string& raw) { return raw.size() > 4000 ? raw.substr(0, 4000) : raw; };
    Card card(0, web.site);
    run(card, 20);
    CHECK(card.flash.project == "old project" && card.restarts == 0);
    CHECK(card.told.size() == 1 && card.told[0].rfind("failed:p1:", 0) == 0);
    CHECK(card.downloads.size() == 3);            // three tries, then it says so
    CHECK(card.flash.fs.files.empty());
  }
  // One bad minute is not a failed night.
  OnePiece web(project("p1")); int bad = 2;
  web.site.spoil = [&](const std::string& raw) { return raw.size() > 4000 && bad-- > 0 ? raw.substr(0, 4000) : raw; };
  Card card(0, web.site); run(card, 2);
  CHECK(card.flash.project == web.o.body && card.told == std::vector<std::string>{"installed:p1:"});
  // Flash that keeps a wrong byte is found by reading back.
  OnePiece again(project("p1")); Card worn(0, again.site); worn.flash.fs.corruptWrite = 2;
  run(worn, 2); CHECK(worn.flash.project == again.o.body && worn.downloads.size() == 3);
}

void refusals() {
  OnePiece web(project("p1")); Card card(0, web.site); card.wiringDiffers = true;
  run(card, 1);
  CHECK(card.flash.project == "old project" && card.restarts == 0);
  CHECK(card.told == std::vector<std::string>{"refused:p1:it changes how the lights are wired"});
  // A website that goes on offering it is not obeyed.
  web.done.clear(); web.site.answer = [&](int, const std::string&, const DailyCheckRecord&) { return say(600, web.line); };
  const size_t before = card.downloads.size(); run(card, 3); CHECK(card.downloads.size() == before);

  OnePiece full(project("p1")); Card small(0, full.site); small.tooFull = true; run(small, 1);
  CHECK(small.told.size() == 1 && small.told[0] == "failed:p1:the card has no room for this project");
  OnePiece broken(project("p1")); Card stuck(0, broken.site); stuck.saveFails = true; run(stuck, 1);
  CHECK(stuck.told.size() == 1 && stuck.told[0] == "refused:p1:the project could not be saved" && stuck.flash.project == "old project");

  // It stages well and then cannot be switched to: three times, not all night.
  OnePiece rotten(project("p1")); Card rot(0, rotten.site); rot.spoilStaged = true; run(rot, 24);
  CHECK(rot.told.size() == 1 && rot.told[0] == "failed:p1:the staged files changed" && rot.asks.size() == 8);

  // Card software without LW_SELF_INSTALL.
  Offer software; software.id = "s1"; software.software = true; software.build = 77;
  OnePiece soft(software); Card plain(0, soft.site); run(plain, 1);
  CHECK(plain.told.size() == 1 && plain.told[0] == "refused:s1:this card takes card software only from a person" && plain.flash.slot.empty());
}

void withdrawn() {
  OnePiece web(project("p1")); bool offered = true;
  web.site.answer = [&](int, const std::string&, const DailyCheckRecord&) { return offered ? say(600, web.line) : say(600); };
  Card card(0, web.site); run(card, 0.3);
  CHECK(std::string(card.engine->stagedId()) == "p1" && !card.engine->switchArmed() && card.restarts == 0);
  offered = false; run(card, 0.3);
  CHECK(std::string(card.engine->stagedId()).empty() && card.flash.fs.files.empty());
  // A changed offer replaces the staged one.
  offered = true; run(card, 0.3); web.o = project("p2"); web.line = web.site.publish(web.o); run(card, 0.4);
  CHECK(std::string(card.engine->stagedId()) == "p2");
}

void powerCutAnywhere() {
  int cuts = 0;
  for (int at = 1; at < 200; at++) {
    OnePiece web(project("p1", 9000)); Card card(0, web.site); card.flash.power.failAt = at;
    run(card, 3);
    CHECK(card.flash.project == web.o.body);      // it gets there all the same
    // A cut after the report but before the note of it means it is said twice.
    CHECK(card.told.size() == 1 || card.told.size() == 2);
    for (const std::string& told : card.told) CHECK(told == "installed:p1:");
    CHECK(card.flash.fs.files.empty());
    if (card.flash.power.failAt) break;           // no write left to cut
    cuts++;
  }
  CHECK(cuts > 15 && cuts < 199); std::printf("daily check: power cut at %d writes\n", cuts);
  // A cut while it waits for the others: it is still staged and needs no download.
  OnePiece web(project("p1")); bool go = false;
  web.site.answer = [&](int, const std::string& staged, const DailyCheckRecord& last) {
    if (dailyCheckToTell(last)) return say(80000);
    return go && staged == "p1" ? say(600, web.line, 60) : say(600, web.line); };
  Card card(0, web.site); run(card, 0.4); const size_t fetched = card.downloads.size();
  card.engine.reset(); run(card, 0.2); go = true; run(card, 0.4);
  CHECK(card.downloads.size() == fetched && card.flash.project == web.o.body);
}

void newProjectThatCrashes() {
  OnePiece web(project("p1")); Card card(0, web.site); card.newProjectCrashes = true;
  run(card, 1);
  CHECK(card.flash.project == "old project" && card.restarts == 2);
  CHECK(card.told == std::vector<std::string>{"returned:p1:it kept restarting"} && card.flash.fs.files.empty());
}

void threePieces() {
  // The website's side of "all or wait", as the contract words it.
  Site site; std::vector<Offer> offers; std::vector<std::string> lines;
  for (const char* id : {"left", "middle", "right"}) { offers.push_back(project(id)); lines.push_back(site.publish(offers.back())); }
  std::set<int> staged, done; uint64_t switchAt = 0, roundUntil = 0;
  site.answer = [&](int card, const std::string& has, const DailyCheckRecord& last) {
    if (dailyCheckToTell(last)) done.insert(card);
    if (done.count(card)) return say(76000);
    if (has == offers[card].id) staged.insert(card);
    if (!roundUntil) roundUntil = worldMs + 2 * 3600000ULL;
    if (staged.size() == 3 && !switchAt) switchAt = worldMs + 900000;
    if (!switchAt) return say(worldMs < roundUntil ? 600 : 76000, lines[card]);
    const long in = switchAt > worldMs ? static_cast<long>((switchAt - worldMs) / 1000) : 0;
    return has == offers[card].id ? say(600, lines[card], in) : say(600, lines[card]);
  };
  Card left(0, site), middle(1, site), right(2, site);
  right.wifi = false;                             // one piece is late
  runAll({&left, &middle, &right}, 1);
  CHECK(left.flash.project == "old project" && middle.flash.project == "old project");
  CHECK(left.asks.size() <= 8);
  right.wifi = true;
  std::vector<uint64_t> changed(3, 0);
  for (int i = 0; i < 3600; i++) {
    int index = 0;
    for (Card* card : {&left, &middle, &right}) {
      card->turn(); if (!changed[index] && card->flash.project != "old project") changed[index] = worldMs; index++;
    }
    worldMs += 1000;
  }
  for (uint64_t at : changed) CHECK(at && at + 5000 > changed[0] && at < changed[0] + 5000);   // together
  CHECK(done.size() == 3);

  // One that never comes: nobody changes, nobody keeps asking all night.
  Site alone; const Offer o = project("a"); const std::string line = alone.publish(o); const uint64_t started = worldMs;
  alone.answer = [&](int, const std::string&, const DailyCheckRecord&) { return say(worldMs < started + 7200000 ? 600 : 76000, line); };
  Card waiting(0, alone); run(waiting, 24);
  CHECK(waiting.flash.project == "old project" && waiting.asks.size() <= 15);
}

void peopleComeFirst() {
  // Someone plays with the piece until 40 minutes in: the switch waits for ten quiet minutes.
  OnePiece web(project("p1")); Card card(0, web.site);
  for (int i = 0; i < 80; i++) { run(card, 0.5 / 60); card.engine->personUsedPiece(); }
  CHECK(card.flash.project == "old project" && card.engine->switchArmed());
  run(card, 9.0 / 60); CHECK(card.flash.project == "old project");
  run(card, 2.0 / 60); CHECK(card.flash.project == web.o.body);
  // But one hour is the most.
  OnePiece busy(project("p1")); Card party(0, busy.site);
  for (int i = 0; i < 130 && party.flash.project == "old project"; i++) { run(party, 0.5 / 60); if (party.engine) party.engine->personUsedPiece(); }
  CHECK(party.flash.project == busy.o.body);

  // A person's own save or update: the check stops at once, counts as no failure, and comes back.
  OnePiece again(project("p1", 60000)); Card saving(0, again.site);
  run(saving, 0.05); while (saving.engine->phase() == DailyCheckPhase::Idle) run(saving, 1.0 / 3600);
  saving.busy = true; saving.turn();
  CHECK(saving.engine->phase() == DailyCheckPhase::Idle && !saving.job && saving.flash.fs.files.empty());
  run(saving, 2); CHECK(saving.asks.size() == 1);
  saving.busy = false; run(saving, 1);
  CHECK(saving.flash.project == again.o.body && saving.told == std::vector<std::string>{"installed:p1:"});
}

void restartsAreNotPolling() {
  Site site; site.answer = [](int, const std::string&, const DailyCheckRecord&) { return say(76000); };
  // It restarts every five minutes for a day.
  Card card(0, site);
  for (int i = 0; i < 288; i++) { run(card, 5.0 / 60); card.engine.reset(); }
  CHECK(card.asks.size() <= 7 && card.asks.size() >= 5);
  // The same with no answer at all, so no clock from outside either.
  Site dead; dead.answer = site.answer; dead.spoil = [](const std::string&) { return std::string(); };
  Card lost(0, dead);
  for (int i = 0; i < 288; i++) { run(lost, 5.0 / 60); lost.engine.reset(); }
  CHECK(lost.asks.size() <= 6);
  // Every restart in the middle of an ask is still counted.
  Card cruel(0, site);
  for (int i = 0; i < 100; i++) { for (int s = 0; s < 1000 && !(cruel.job && cruel.engine); s++) { cruel.turn(); worldMs += 1000; } cruel.engine.reset(); cruel.job.reset(); }
  CHECK(cruel.asks.size() <= 7);
  // A lamp on an evening timer, two hours a day: every evening counts as a new day.
  Card evening(0, site);
  for (int day = 0; day < 20; day++) { run(evening, 2); evening.engine.reset(); worldMs += 22 * 3600000ULL; }
  CHECK(evening.asks.size() == 20);
}

void installNightHasALimit() {
  // A website that always says "ask again in five minutes" and always offers more.
  Site site; int n = 0;
  site.answer = [&](int, const std::string&, const DailyCheckRecord&) { return say(1, site.publish(project(("x" + std::to_string(n++)).c_str()))); };
  Card card(0, site); run(card, 23.9);
  CHECK(card.asks.size() <= 6 + 24);
  CHECK(card.flash.project == "old project");
}

void cardSoftware() {
  Offer software; software.id = "s1"; software.software = true; software.build = 77;
  OnePiece web(software); Card card(0, web.site); card.selfInstall = true;
  run(card, 1);
  CHECK(card.flash.build == "build-77" && card.told == std::vector<std::string>{"installed:s1:"});
  // One that comes back is told as such, and tried once more, not for ever.
  OnePiece bad(software); Card back(0, bad.site); back.selfInstall = true; back.newBuildFails = true;
  bad.site.answer = [&](int, const std::string& staged, const DailyCheckRecord&) { return staged == "s1" ? say(40000, bad.line, 5) : say(40000, bad.line); };
  run(back, 100);
  CHECK(back.flash.build == "build-old" && back.refusals == 2);
  CHECK(back.told.size() == 3 && back.told[0] == "returned:s1:kept restarting" && back.told[2] == "refused:s1:came back twice");
  // It said "installed" and fell over later, in its first half hour.
  OnePiece late(software); Card fell(0, late.site); fell.selfInstall = true; run(fell, 0.5);
  CHECK(fell.told.size() == 1);
  fell.flash.build = "build-old"; fell.flash.cameBack = "build-77"; fell.flash.cameBackWhy = "no wifi"; fell.engine.reset();
  run(fell, 0.5); CHECK(fell.told.size() == 2 && fell.told[1] == "returned:s1:no wifi");
  // On trial: it asks and reports, but takes nothing in.
  OnePiece wait(project("p1")); Card trial(0, wait.site); trial.trial = true; run(trial, 0.4);
  CHECK(trial.asks.size() == 1 && trial.downloads.empty());
  trial.trial = false; run(trial, 1); CHECK(trial.flash.project == wait.o.body);
  // A person's own update takes the slot: what was staged there is gone.
  OnePiece slot(software); slot.site.answer = [&](int, const std::string&, const DailyCheckRecord&) { return say(600, slot.line); };
  Card own(0, slot.site); own.selfInstall = true; run(own, 0.2); CHECK(std::string(own.engine->stagedId()) == "s1");
  own.engine->personTakesOver(); CHECK(std::string(own.engine->stagedId()).empty());
  // The plug is pulled anywhere in it.
  for (int at = 1; at < 60; at++) {
    OnePiece cut(software); Card c(0, cut.site); c.selfInstall = true; c.flash.power.failAt = at; run(c, 3);
    CHECK(c.flash.build == "build-77" && !c.told.empty() && c.told.size() <= 2 && c.told.back() == "installed:s1:");
  }
}

}  // namespace

int main() {
  smallRules(); httpAnswers(); quietDays(); clockWraps(); badAnswers(); oneNight(); damagedDownloads();
  refusals(); withdrawn(); powerCutAnywhere(); newProjectThatCrashes(); threePieces(); peopleComeFirst();
  restartsAreNotPolling(); installNightHasALimit(); cardSoftware();
  std::printf("daily check: whole nights passed (engine %zu bytes)\n", sizeof(DailyCheckEngine));
  return 0;
}
