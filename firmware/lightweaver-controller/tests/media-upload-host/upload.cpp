// Drives the shipped LightweaverMedia.cpp: one JSON request per input line
// ("<path> <body>"), one "<status> <reply>" line out. tests/media-upload-commit.mjs
// plays the browser.
#include <Arduino.h>
#include <ArduinoJson.h>
#include <LittleFS.h>
#include <SD.h>
#include <WebServer.h>
#include <iostream>

#include "LightweaverMedia.h"
#include "LightweaverOwnerCapability.h"
#include "LightweaverProjectRepository.h"

uint32_t g_hostMillis = 1000;
fs::FS LittleFS;
HostSd SD;

// What the rest of the firmware answers while an owner saves a project.
String runtimeCardId() { return "lw-host"; }
String runtimeBootId() { return "boot-1"; }
String runtimeNetworkIdentity() { return "net-1"; }
bool runtimeSequenceFileInUse(const String&) { return false; }
bool corsOriginAllowed(const String&) { return true; }
bool lightweaverFirmwareUpdateActive() { return false; }
bool lightweaverFirmwareBootProbationActive() { return false; }
bool lightweaverCardStudioMutationsEnabled() { return true; }
const char* lightweaverCardStudioValidationError() { return ""; }
void lightweaverCrashNoteActivity(const char*) {}
void lightweaverDailyCheckPersonUsedPiece() {}
bool LightweaverProjectRepository::begin(String&, bool) { available_ = true; head_.current = "head-1"; return true; }
LightweaverProjectRepository& lightweaverProjectRepository() {
  static LightweaverProjectRepository repository;
  return repository;
}

int main(int argc, char** argv) {
  if (argc > 1 && std::string(argv[1]) == "sd") SD.card = CARD_SDHC;
  String message;
  lightweaverProjectRepository().begin(message);
  LightweaverOwnerBinding owner;
  owner.cardId = "lw-host"; owner.bootId = "boot-1"; owner.networkIdentity = "net-1";
  owner.allowedOrigin = "https://led.mandalacodes.com"; owner.host = "lightweaver.local";
  owner.ownerSessionId = "session-1"; owner.operationGeneration = 1; owner.expectedProjectHead = "head-1";
  if (!lightweaverOwnerCapability().issue(owner, "host-token", millis())) return 2;
  WebServer server;
  registerLightweaverMedia(server);
  std::string line;
  while (std::getline(std::cin, line)) {
    const size_t space = line.find(' ');
    // "table <sha256> <hex>": the daily check fetched this one and staged it.
    // "damage <path>": spoil a kept file, as worn flash would.
    if (line.compare(0, 7, "damage ") == 0) {
      LittleFS.files[line.substr(7)] = "spoiled";
      continue;
    }
    if (line.compare(0, 6, "table ") == 0) {
      const std::string sha = line.substr(6, 64), hex = line.substr(71);
      std::string bytes;
      for (size_t at = 0; at + 1 < hex.size(); at += 2) bytes += static_cast<char>(std::stoi(hex.substr(at, 2), nullptr, 16));
      LittleFS.files["/lw-check/file0"] = bytes;
      String why;
      const bool kept = lightweaverInstallPositionTable("/lw-check/file0", "/lw-check/table.tmp", sha.c_str(), bytes.size(), why);
      std::cout << (kept ? 200 : 422) << " {\"why\":\"" << why.c_str() << "\"}" << std::endl;
      continue;
    }
    server.post(line.substr(0, space), line.substr(space + 1));
    std::cout << server.status << ' ' << server.body.c_str() << std::endl;
  }
  std::cerr << "files:";
  for (const fs::FS* store : {static_cast<const fs::FS*>(&LittleFS), static_cast<const fs::FS*>(&SD)})
    for (const auto& file : store->files) std::cerr << ' ' << file.first;
  std::cerr << std::endl;
}
