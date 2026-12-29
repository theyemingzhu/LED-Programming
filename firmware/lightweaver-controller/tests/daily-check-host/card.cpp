// Runs the shipped LightweaverDailyCheck.cpp: the real task, JSON, HTTP,
// staging and engine, against a website made of a function. The network task
// runs to its end on this thread, and whenever it waits the card's loop gets a
// few turns, as on the two cores of the card.

#include "../../src/LightweaverDailyCheck.cpp"

#include <iostream>
#include <set>

#define CHECK(condition) do { if (!(condition)) { \
  std::printf("daily-check-host/card.cpp:%d failed: %s\n", __LINE__, #condition); std::exit(1); } } while (0)

uint32_t g_hostMillis = 5000;
HostEsp ESP; HostWiFi WiFi; HostTls hostTls; HostSlot hostSlot;
size_t hostInternalFree = 120000; long hostBlocks = 0;
esp_reset_reason_t hostResetReason = ESP_RST_POWERON;
std::function<std::string(const std::string&)> hostWebsite;
void (*hostTask)(void*) = nullptr; bool hostTaskRefused = false;
fs::FS cardFs;

// ---- The rest of the card
struct World {
  std::string project = "{\"piece\":\"old\"}", wifi = "Smith family 5G";
  bool updating = false, live = false, studioStream = false, admitted = true, probation = false, rewires = false;
  bool crashLoop = false, outputs = true, saveFails = false, trialActive = false; int saves = 0; bool restarted = false;
  WiringCandidateState wiring = WIRING_CANDIDATE_NONE;
  std::vector<std::string> tables;
  FirmwareTrialRecord trial = {};
} world;
String lightweaverStatusBody() {
  JsonDocument doc; doc["cardId"] = "lw-host"; doc["projectId"] = "old"; doc["currentPatternId"] = "embers";
  doc["piece"]["hostname"] = "smith-hall"; doc["wifi"]["ssid"] = world.wifi; doc["wifi"]["ip"] = "192.168.1.9";
  doc["wifi"]["stationIp"] = "192.168.1.9"; doc["streamWindow"] = "w-1"; doc["streamScreen"] = "layout";
  lightweaverDailyCheckReport(doc.as<JsonObject>(), true);
  std::string text; serializeJson(doc, text); return text;
}
String lightweaverFirmwareInfoBody() {
  JsonDocument doc; doc["buildNumber"] = 12; doc["rssi"] = -61; doc["wifi"]["ssid"] = world.wifi;
  doc["wifi"]["hostname"] = "smith-hall"; doc["limits"]["maxLooks"] = 64;
  lightweaverDailyCheckReport(doc.as<JsonObject>(), false);
  std::string text; serializeJson(doc, text); return text;
}
bool lightweaverProjectChangesWiring(const String& json, bool& changes, String& message) {
  if (json.c_str()[0] != '{') { message = "config is not\nvalid \"json\""; return false; }
  changes = world.rewires; return true;
}
bool lightweaverSaveProjectBeforeRestart(const String& json, String& message) {
  if (world.saveFails) { message = "nvs write failed"; return false; }
  world.saves++; world.project = json.c_str(); return true;
}
bool lightweaverInstallPositionTable(const char* staged, const char* temp, const char* sha, size_t bytes, String&) {
  CHECK(cardFs.exists(staged) && std::string(temp).find("/lw-check/") == 0 && cardFs.open(staged).size() == bytes);
  world.tables.push_back(sha); return true;
}
String runtimeStoredProjectJson() { return world.project; }
String runtimeCardId() { return "lw-host"; }
bool runtimeMutationAdmitted(bool) { return world.admitted; }
bool runtimeStudioStreaming() { return world.studioStream; }
bool runtimeSafeModeActive() { return false; }
bool runtimeConfigValid() { return true; }
bool runtimeKnownGoodProject() { return !world.project.empty(); }
bool runtimeOutputDriverReady() { return world.outputs; }
uint32_t runtimeWiringProbationRemainingMs() { return 0; }
WiringSafetyStatus getRuntimeWiringSafetyStatus() { WiringSafetyStatus status; status.candidateState = world.wiring; return status; }
bool lightweaverFirmwareUpdateActive() { return world.updating; }
bool lightweaverHttpFrameStreamActive() { return world.live; }
bool lightweaverFirmwareBootProbationActive() { return world.probation; }
bool lightweaverFirmwareTrialActive() { return world.trialActive; }
bool lightweaverFirmwareTrialRefuses(const char* build) { return firmwareTrialRefuses(world.trial, build); }
const FirmwareTrialRecord& lightweaverFirmwareTrialRecord() { return world.trial; }
bool lightweaverCrashLoopDetected() { return world.crashLoop; }
fs::FS* lightweaverConfigFilesystem() { return &cardFs; }
void lightweaverConfigFilesystemUsage(size_t& total, size_t& used) { total = 3400000; used = cardFs.usedBytes(); }
bool LightweaverProjectRepository::begin(String&, bool) { available_ = true; return true; }
LightweaverProjectRepository& lightweaverProjectRepository() { static LightweaverProjectRepository repository; return repository; }

// ---- The website
std::string sha(const std::string& text) { char out[65] = {}; sha256Hex(reinterpret_cast<const uint8_t*>(text.data()), text.size(), out); return out; }
const std::string kToken = "Zq3abcdefghijklmnopqrstuvwxyz0123456789-_AB";
struct Site {
  std::map<std::string, std::string> pages; std::vector<std::string> requests, bodies;
  std::string offer = "null", staged, lastResult, lastReason; int asks = 0; bool settled = false;
  static std::string http(const std::string& body, const char* status = "200 OK") {
    return std::string("HTTP/1.1 ") + status + "\r\nDate: Sat, 26 Dec 2026 03:30:00 GMT\r\nContent-Length: " + std::to_string(body.size()) + "\r\n\r\n" + body;
  }
  std::string operator()(const std::string& request) {
    requests.push_back(request);
    const size_t space = request.find(' '), end = request.find(' ', space + 1);
    const std::string method = request.substr(0, space), path = request.substr(space + 1, end - space - 1);
    CHECK(request.find("\r\nHost: led.mandalacodes.com\r\n") != std::string::npos);
    const bool own = path.rfind("/api/piece/", 0) == 0;
    CHECK((request.find("Authorization: Bearer " + kToken + "\r\n") != std::string::npos) == own);   // the token goes nowhere else
    if (path != "/api/piece/check") return pages.count(path) ? http(pages[path]) : http("no", "404 Not Found");
    CHECK(method == "POST"); asks++;
    bodies.push_back(request.substr(request.find("\r\n\r\n") + 4));
    CHECK(request.find("Content-Length: " + std::to_string(bodies.back().size()) + "\r\n") != std::string::npos);
    JsonDocument ask; CHECK(!deserializeJson(ask, bodies.back()));
    CHECK(ask["v"] == 1 && ask["cardId"] == "lw-host" && ask["info"]["buildNumber"] == 12 && ask["status"]["projectId"] == "old");
    staged = ask["staged"] | "?";
    if (!ask["last"].isNull()) { lastResult = ask["last"]["result"] | ""; lastReason = ask["last"]["reason"] | ""; settled = true; }
    const std::string now = settled ? "null" : offer;
    const bool go = now != "null" && now.find("\"" + staged + "\"") != std::string::npos;
    return http("{\"v\":1,\"nextInS\":76000,\"offer\":" + now + ",\"switchInS\":" + (go ? "5" : "null") + "}");
  }
  void offerProject(const std::string& id, const std::string& config, const std::string& table) {
    const std::string base = "/api/piece/offer/" + id;
    pages[base + "/config"] = config; pages[base + "/file/" + sha(table)] = table;
    offer = "{\"id\":\"" + id + "\",\"kind\":\"project\",\"config\":{\"url\":\"" + base + "/config\",\"bytes\":" + std::to_string(config.size()) +
        ",\"sha256\":\"" + sha(config) + "\"},\"files\":[{\"url\":\"" + base + "/file/" + sha(table) + "\",\"file\":\"/positions/" + sha(table) +
        ".lwpos\",\"bytes\":" + std::to_string(table.size()) + ",\"sha256\":\"" + sha(table) + "\",\"kind\":\"positions\"}]}";
  }
};
Site site;

// ---- Running it
std::function<void()> whileWaiting;
int depth = 0;
void loopTurn() { handleLightweaverDailyCheck(); }
void hostTaskWaits(uint32_t ms) {
  g_hostMillis += ms ? ms : 1;
  if (whileWaiting) whileWaiting();
  if (depth++ == 0) for (int i = 0; i < 3; i++) loopTurn();
  depth--;
}
void restarted() {
  // The process stays; what the card forgets at a restart is taken away here.
  CHECK(!hostTask && g_job.state.load() == NetFree);
  lwDeleteLarge(g_service); g_service = nullptr; g_started = false; world.restarted = true;
  hostResetReason = ESP_RST_SW; g_hostMillis = 5000;
}
void run(double minutes, uint32_t step = 250) {
  for (uint64_t gone = 0; gone < static_cast<uint64_t>(minutes * 60000); gone += step) {
    g_hostMillis += step;
    try { loopTurn(); } catch (Restart&) { restarted(); }
    if (hostTask) { auto task = hostTask; task(nullptr); hostTask = nullptr; }
  }
}
void fresh() {
  if (g_service) lwDeleteLarge(g_service);
  g_service = nullptr; g_started = false; CHECK(!hostTask); clearJob();
  world = World(); site = Site(); hostTls = HostTls(); hostSlot = HostSlot(); cardFs = fs::FS(); Preferences::store().clear();
  WiFi.joined = true; hostInternalFree = 120000; whileWaiting = nullptr; hostResetReason = ESP_RST_POWERON; g_hostMillis = 5000;
  hostWebsite = [](const std::string& request) { return site(request); };
  String message; CHECK(lightweaverDailyCheckSetToken(kToken.c_str(), true, message) == LightweaverDailyCheckLink::Saved);
}
void nothingLeft() { run(0.1); CHECK(hostBlocks == 0 && hostTls.open == 0 && cardFs.files.empty()); }
std::string bigProject() { std::string text = "{\"piece\":\"new\",\"filler\":\""; while (text.size() < 41000) text += "abcdefghij"; return text + "\"}"; }

void link() {
  fresh(); String message;
  for (const char* bad : {"", "short", "Zq3abcdefghijklmnopqrstuvwxyz0123456789-_A\n", "Zq3abcdefghijklmnopqrstuvwxyz0123456789-_ABC"})
    CHECK(lightweaverDailyCheckSetToken(bad, true, message) == LightweaverDailyCheckLink::BadToken);
  run(1);
  CHECK(site.asks == 1 && hostTls.host == "led.mandalacodes.com");
  for (const std::string& secret : {kToken, world.wifi, std::string("192.168"), std::string("smith-hall"), std::string("rssi"), std::string("streamWindow"), std::string("w-1")})
    CHECK(site.bodies[0].find(secret) == std::string::npos);
  CHECK(site.bodies[0].find("\"currentPatternId\":\"embers\"") != std::string::npos && site.bodies[0].find("\"maxLooks\":64") != std::string::npos);
  JsonDocument status; deserializeJson(status, lightweaverStatusBody().c_str());
  CHECK(status["dailyCheck"]["on"] == true && status["dailyCheck"]["lastResult"] == "ok" && status["dailyCheck"]["lastAt"].as<int>() < 60 &&
        status["dailyCheck"]["nextInS"].as<int>() > 75000 && status["capabilities"]["dailyCheck"] == 1);
  CHECK(status["capabilities"]["selfInstall"].isNull() == (LW_SELF_INSTALL == 0));
  CHECK(std::string(lightweaverStatusBody().c_str()).find(kToken) == std::string::npos);
  // It stays on over a restart, and off means off.
  restarted(); run(4); CHECK(site.asks == 2);
  CHECK(lightweaverDailyCheckSetToken(nullptr, false, message) == LightweaverDailyCheckLink::Saved);
  CHECK(!Preferences::store()["lightweaver"].count("dcToken"));
  restarted(); run(60 * 30, 5000); CHECK(site.asks == 2);
  deserializeJson(status, lightweaverStatusBody().c_str());
  CHECK(status["dailyCheck"]["on"] == false && status["dailyCheck"]["lastAt"].isNull() && status["dailyCheck"]["nextInS"].isNull());
  nothingLeft();
}

void project() {
  fresh(); const std::string config = bigProject(), table = std::string("LWPOS1") + std::string(9000, 'p');
  site.offerProject("v12", config, table); run(20);
  CHECK(world.project == config && world.saves == 1 && world.restarted && world.tables == std::vector<std::string>{sha(table)});
  CHECK(site.lastResult == "installed" && site.asks == 3);
  nothingLeft();
  // Refused: other wiring, an unreadable project, a save that fails. The old one stays.
  for (int kind = 0; kind < 3; kind++) {
    fresh(); site.offerProject("v13", kind == 1 ? "[1]" : config, table);
    world.rewires = kind == 0; world.saveFails = kind == 2; run(20);
    CHECK(world.project == "{\"piece\":\"old\"}" && !world.restarted && site.lastResult == "refused");
    CHECK(site.lastReason == (kind == 0 ? "it changes how the lights are wired, so a person has to look" : kind == 1 ? "config is not valid \"json\"" : "nvs write failed"));
    nothingLeft();
  }
  // It keeps restarting with the new one: the old one comes back.
  fresh(); site.offerProject("v14", config, table);
  while (!world.restarted) run(250 / 60000.0);
  world.crashLoop = true; run(0.05); world.crashLoop = false; run(20);
  CHECK(world.project == "{\"piece\":\"old\"}" && site.lastResult == "returned" && world.saves == 2);
  nothingLeft();
  // Offers this card does not take.
  for (const char* odd : {"{\"id\":\"q\",\"kind\":\"film\"}", "{\"id\":\"q\",\"kind\":\"project\"}",
      "{\"id\":\"q\",\"kind\":\"project\",\"config\":{\"url\":\"https://evil.example/c\",\"bytes\":5,\"sha256\":\"aa\"}}"}) {
    fresh(); site.offer = odd; run(20); CHECK(site.lastResult == "refused" && !world.restarted && site.requests.size() == 2);
  }
  fresh(); site.offerProject("v15", config, table);
  const size_t at = site.offer.find("/positions/"); site.offer.replace(at, 11, "/sequences/"); run(20);
  CHECK(site.lastResult == "refused" && site.requests.size() == 2);
}

void badNetwork() {
  fresh(); hostTls.reachable = false; run(5); CHECK(site.asks == 0 && hostTls.connects == 1); nothingLeft();
  fresh(); hostTls.stall = true; run(5); CHECK(site.asks == 1);
  JsonDocument status; deserializeJson(status, lightweaverStatusBody().c_str());
  CHECK(status["dailyCheck"]["lastResult"] == "the website went quiet" && status["dailyCheck"]["nextInS"].as<int>() > 21000); nothingLeft();
  fresh(); hostWebsite = [](const std::string&) { return std::string("HTTP/1.1 302 Found\r\nLocation: https://evil.example/\r\nContent-Length: 0\r\n\r\n"); };
  run(5); CHECK(hostTls.connects == 1 && hostTls.host == "led.mandalacodes.com"); nothingLeft();
  fresh(); hostWebsite = [](const std::string&) { return Site::http("[[[[[[[[[[[[[[[[[[[[[[[["); }; run(5); CHECK(!world.restarted); nothingLeft();
  fresh(); hostWebsite = [](const std::string&) { return Site::http(std::string(9000, ' ')); }; run(5); nothingLeft();
  // Short of memory, or no task to be had: it waits, and nothing is lost.
  fresh(); hostInternalFree = 40000; run(10); CHECK(hostTls.connects == 0); hostInternalFree = 120000; run(1); CHECK(site.asks == 1);
  fresh(); hostTaskRefused = true; run(5); hostTaskRefused = false; CHECK(site.asks == 0); nothingLeft();
}

void peopleFirst() {
  // An update by a person starts while a download is on its way.
  fresh(); site.offerProject("v12", bigProject(), "LWPOS1xx");
  int waits = 0; whileWaiting = [&] { if (site.requests.size() == 2 && ++waits == 5) { world.updating = true; lightweaverDailyCheckPersonTakesOver(); } };
  run(8); CHECK(site.requests.size() == 2 && world.updating); nothingLeft();
  whileWaiting = nullptr; world.updating = false; run(30); CHECK(site.lastResult == "installed");
  for (int kind = 0; kind < 4; kind++) {
    fresh(); world.live = kind == 0; world.studioStream = kind == 1; world.probation = kind == 2;
    if (kind == 3) world.wiring = WIRING_CANDIDATE_AWAITING_CONFIRMATION;
    run(30); CHECK(hostTls.connects == 0);
    world = World(); run(1); CHECK(site.asks == 1);
  }
  // A wiring change that waits for a person holds a new project back, not the asking.
  fresh(); world.wiring = WIRING_CANDIDATE_STAGED; site.offerProject("v12", bigProject(), "LWPOS1xx"); run(60);
  CHECK(site.lastResult == "failed" && !world.restarted);
  // A person saved something: ten quiet minutes, also over the restart that follows.
  fresh(); site.offerProject("v12", bigProject(), "LWPOS1xx"); restarted(); world.restarted = false; run(9); CHECK(!world.restarted && site.staged == "v12");
  run(3); CHECK(world.restarted);
}

#if LW_SELF_INSTALL
struct Release { std::string build = std::string(40, 'b'), ticket = "TICKET bbbb", signature = "SIGNATURE\n", image; uint32_t number = 50; int started = 0; } release;
bool lightweaverCheckSignedRelease(const uint8_t* bytes, size_t length, const char* signature, const char* build, LightweaverSignedRelease& out, String& error) {
  if (std::string(reinterpret_cast<const char*>(bytes), length) != release.ticket || std::string(signature) != "SIGNATURE" || release.build != build) { error = "ticket signature rejected"; return false; }
  out.buildId = build; out.firmwareVersion = "1.6.0"; out.buildNumber = release.number; out.imageSize = release.image.size(); out.imageSha256 = sha(release.image); return true;
}
bool lightweaverSlotHoldsRelease(const LightweaverSignedRelease& wanted) { return sha(hostSlot.bytes) == wanted.imageSha256.c_str(); }
bool lightweaverStartReleaseNext(const LightweaverSignedRelease&, String&) { release.started++; world.trial.magic = kFirmwareTrialMagic; world.trial.active = 1; snprintf(world.trial.build, 41, "%s", release.build.c_str()); return true; }

void offerSoftware() {
  release = Release(); while (release.image.size() < 300001) release.image += static_cast<char>(release.image.size() * 31 >> 3);
  const auto item = [](const std::string& url, const std::string& body) { site.pages[url] = body;
    return "{\"url\":\"" + url + "\",\"size\":" + std::to_string(body.size()) + ",\"sha256\":\"" + sha(body) + "\"}"; };
  site.pages["/firmware/release-manifest.json"] = "{\"buildId\":\"" + release.build + "\",\"buildNumber\":50,\"firmwareVersion\":\"1.6.0\",\"update\":{\"ticket\":" +
      item("/firmware/r/t.json", release.ticket) + ",\"signature\":" + item("/firmware/r/t.sig", release.signature) + ",\"image\":" + item("/firmware/r/app.bin", release.image) + "}}";
  site.offer = "{\"id\":\"s50\",\"kind\":\"software\",\"software\":{\"build\":50,\"version\":\"1.6.0\",\"manifestUrl\":\"/firmware/release-manifest.json\"}}";
}
void software() {
  fresh(); offerSoftware(); while (!world.restarted) { run(250 / 60000.0); CHECK(g_hostMillis < 60 * 60000U); }
  CHECK(hostSlot.bytes == release.image && release.started == 1 && hostSlot.begun == 1 && !hostSlot.open);
  // The old version runs again: it says why.
  world.trial.active = 0; snprintf(world.trial.failedBuild, 41, "%s", release.build.c_str()); snprintf(world.trial.failedReason, 46, "kept restarting"); world.trial.failures = 1;
  run(20); CHECK(site.lastResult == "returned" && site.lastReason == "kept restarting"); nothingLeft();
  // Twice is enough.
  fresh(); offerSoftware(); world.trial.magic = kFirmwareTrialMagic; world.trial.failures = 2; snprintf(world.trial.failedBuild, 41, "%s", release.build.c_str());
  run(20); CHECK(site.lastResult == "refused" && hostSlot.begun == 0); nothingLeft();
  // A wrong signature, or a ticket for another build: before the slot is touched.
  fresh(); offerSoftware(); release.ticket = "other"; run(20); CHECK(site.lastResult == "refused" && hostSlot.begun == 0); nothingLeft();
  fresh(); offerSoftware(); release.number = 51; run(20); CHECK(site.lastResult == "refused" && hostSlot.begun == 0); nothingLeft();
  // A changed byte, a cut image: never started, told after three tries.
  fresh(); offerSoftware(); site.pages["/firmware/r/app.bin"][200000] ^= 1; run(60); CHECK(site.lastResult == "failed" && release.started == 0 && hostSlot.begun == 3); nothingLeft();
  fresh(); offerSoftware(); site.pages["/firmware/r/app.bin"].resize(200000); run(60); CHECK(site.lastResult == "failed" && release.started == 0); nothingLeft();
  // The slot changes after it was checked: found again before the switch.
  fresh(); offerSoftware(); bool touched = false;
  whileWaiting = [&] { if (site.staged == "s50" && !touched) { touched = true; hostSlot.bytes[5] ^= 1; } };
  while (!world.restarted) { run(250 / 60000.0); CHECK(g_hostMillis < 60 * 60000U); }
  CHECK(touched && release.started == 1 && hostSlot.begun == 2 && hostSlot.bytes == release.image);
  // A person updates in the middle of the image: the slot is theirs at once.
  fresh(); offerSoftware(); bool taken = false;
  whileWaiting = [&] { if (hostSlot.bytes.size() > 100000 && !taken) { taken = true; world.updating = true; lightweaverDailyCheckPersonTakesOver(); CHECK(!hostSlot.open); hostSlot.bytes = "theirs"; } };
  run(9); CHECK(taken && hostSlot.bytes == "theirs" && release.started == 0); nothingLeft();
}
#else
void software() {
  fresh(); site.offer = "{\"id\":\"s50\",\"kind\":\"software\",\"software\":{\"build\":50,\"version\":\"1.6.0\",\"manifestUrl\":\"/firmware/release-manifest.json\"}}";
  run(20); CHECK(site.lastResult == "refused" && site.lastReason == "this card takes card software only from a person" && hostSlot.begun == 0 && site.requests.size() == 2);
  nothingLeft();
}
#endif

void privateNames() {
  // Whatever depth, and also when the long tables have to go to fit.
  JsonDocument ask; for (int i = 0; i < 900; i++) ask["status"]["kaleidoscopeMappings"].add("0123456789012345678901234567890123456789");
  ask["info"]["a"]["b"][0]["ssid"] = "home"; ask["status"]["projectId"] = "x"; DailyCheckRecord record; dailyCheckClear(record);
  CHECK(dailyCheckFinishAsk(ask, "lw-1", "", record) && measureJson(ask) <= 32768 && ask["status"]["kaleidoscopeMappings"].isNull() &&
        ask["status"]["projectId"] == "x" && ask["last"].isNull() && ask["info"]["a"]["b"][0]["ssid"].isNull());
  for (int i = 0; i < 900; i++) ask["status"]["other"].add("0123456789012345678901234567890123456789");
  CHECK(!dailyCheckFinishAsk(ask, "lw-1", "", record));
}

int main() {
  String message; lightweaverProjectRepository().begin(message);
  privateNames(); link(); project(); badNetwork(); peopleFirst(); software();
  std::printf("daily check on the card code passed (LW_SELF_INSTALL=%d)\n", LW_SELF_INSTALL);
  return 0;
}
