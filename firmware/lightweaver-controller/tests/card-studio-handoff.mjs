import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const source = readFileSync(new URL('../src/LightweaverCardStudio.cpp', import.meta.url), 'utf8');
const web = readFileSync(new URL('../src/LightweaverWeb.cpp', import.meta.url), 'utf8');
const main = readFileSync(new URL('../src/main.cpp', import.meta.url), 'utf8');
const start = source.indexOf('bool handleLightweaverCardStudioHandoff(WebServer& server,');
const end = source.indexOf('\nvoid registerLightweaverCardStudio(', start);
assert(start > 0 && end > start);
const handler = source.slice(start, end);
const compatibilityDefault = source.match(/#ifndef LW_CARD_STUDIO_HANDOFF_V1\s*#define LW_CARD_STUDIO_HANDOFF_V1 0\s*#endif/)[0];
assert.match(main, /"lw-%012llx"/);
assert.match(main, /ESP\.getEfuseMac\(\) & 0xFFFFFFFFFFFFULL/);
assert.match(source, /#ifndef LW_CARD_STUDIO_HANDOFF_V1\s*#define LW_CARD_STUDIO_HANDOFF_V1 0/);
assert.match(web, /void handleStatus\(\) \{\s*if \(handleLightweaverCardStudioHandoff\(server, runtimeCardId\(\)\)\) return;\s*sendCors\(\);\s*server\.send\(200, "application\/json", statusBody\(\)\);/);
assert.doesNotMatch(handler, /Location|sendCardStudioFallback|sendCardStudioAsset\(/);

const directory = mkdtempSync(join(tmpdir(), 'lw-handoff-gate-'));
const harness = `
#include <cassert>
#include <cstring>
#include <iostream>
#include <string>
#include <vector>
#include <utility>
#include <cstdint>
struct String : std::string {
  using std::string::string;
  String(const std::string& s) : std::string(s) {}
  bool startsWith(const char* prefix) const { return rfind(prefix, 0) == 0; }
};
struct WebServer {
  std::vector<std::pair<std::string, std::string>> query, headers;
  int status = 0;
  std::string type, body;
  int args() const { return query.size(); }
  bool hasArg(const char* key) const {
    for (const auto& item : query) if (item.first == key) return true;
    return false;
  }
  String arg(const char* key) const {
    for (const auto& item : query) if (item.first == key) return String(item.second);
    return String("");
  }
  void sendHeader(const char* key, const char* value) { headers.emplace_back(key, value); }
  void send(int code, const char* mime, const char* bytes) { status=code; type=mime; body=bytes; }
  void send_P(int code, const char* mime, const char* bytes, size_t length) {
    status=code; type=mime; body=std::string(bytes,length);
  }
};
struct Asset { const char* path; const char* contentType; const char* contentEncoding; const uint8_t* bytes; size_t compressedSize; };
static const uint8_t packed[] = { 0x42, 0x52, 0x00, 0x31 };
static Asset LW_CARD_STUDIO_ASSETS[] = {{"/studio/", "text/html; charset=utf-8", "br", packed, sizeof(packed)}};
static const size_t LW_CARD_STUDIO_ASSET_COUNT = 1;
static bool g_cardStudioMutationsEnabled = true;
${compatibilityDefault}
${handler}
static WebServer valid() {
  WebServer server;
  server.query={{"studioHandoff","1"},{"expectedCardId","lw-001122abcdef"}};
  return server;
}
static std::string closed(WebServer server) {
  assert(handleLightweaverCardStudioHandoff(server,"lw-001122abcdef"));
  assert(server.status==409);
  assert(server.type=="text/html; charset=utf-8");
  assert(server.body.find("https://led.mandalacodes.com/")!=std::string::npos);
  assert(server.body.find("<script")==std::string::npos);
  assert(server.body.find("<form")==std::string::npos);
  assert(server.body.find("<button")==std::string::npos);
  bool noStore=false;
  for(const auto& header:server.headers) {
    assert(header.first!="Location");
    if(header.first=="Cache-Control" && header.second.find("no-store")!=std::string::npos)noStore=true;
  }
  assert(noStore);
  return server.body;
}
int main(int argc, char**) {
  WebServer bare;
  assert(!handleLightweaverCardStudioHandoff(bare,"lw-001122abcdef"));
  assert(bare.status==0 && bare.headers.empty());
  auto server=valid();
#if LW_CARD_STUDIO_HANDOFF_V1 == 1
  assert(handleLightweaverCardStudioHandoff(server,"lw-001122abcdef"));
  assert(server.status==200);
  assert(server.body==std::string(reinterpret_cast<const char*>(packed),sizeof(packed)));
  bool encoded=false,noStore=false,noFrames=false;
  for(const auto& header:server.headers) {
    assert(header.first!="Location");
    if(header.first=="Content-Encoding" && header.second=="br")encoded=true;
    if(header.first=="Content-Security-Policy" && header.second.find("frame-ancestors 'none'")!=std::string::npos)noFrames=true;
    if(header.first=="Cache-Control" && header.second.find("no-store")!=std::string::npos)noStore=true;
  }
  assert(encoded && noStore && noFrames);
#else
  const auto recoveryHtml = closed(server);
  if (argc > 1) std::cout << recoveryHtml;
#endif
  for(const auto& id:{"lw-001122abcdee","lw-001122abcdeF","lw-001122abcde","LW-001122abcdef","lw-001122abcdeg","<script>alert(1)</script>"}) {
    auto bad=valid();bad.query[1].second=id;closed(bad);
  }
  for(const auto& version:{"","0","2","01","1x"}) {
    auto bad=valid();bad.query[0].second=version;closed(bad);
  }
  auto missingId=valid();missingId.query.pop_back();closed(missingId);
  auto missingVersion=valid();missingVersion.query.erase(missingVersion.query.begin());closed(missingVersion);
  auto duplicateId=valid();duplicateId.query.push_back(duplicateId.query.back());closed(duplicateId);
  auto duplicateVersion=valid();duplicateVersion.query.push_back(duplicateVersion.query.front());closed(duplicateVersion);
  auto extra=valid();extra.query.emplace_back("redirect","/");closed(extra);
  g_cardStudioMutationsEnabled=false;closed(valid());
  g_cardStudioMutationsEnabled=true;
  LW_CARD_STUDIO_ASSETS[0].path="/studio/index.html";closed(valid());
}
`;
try {
  const input = join(directory, 'handoff.cpp');
  writeFileSync(input, harness);
  for (const version of [null, 0, 1]) {
    const binary = join(directory, `handoff-${version}`);
    const define = version === null ? [] : [`-DLW_CARD_STUDIO_HANDOFF_V1=${version}`];
    execFileSync('c++', ['-std=c++11', ...define, input, '-o', binary]);
    if (version === null && process.env.LW_HANDOFF_REFUSAL_HTML) {
      writeFileSync(process.env.LW_HANDOFF_REFUSAL_HTML, execFileSync(binary, ['--emit']));
    } else {
      execFileSync(binary);
    }
  }
} finally {
  rmSync(directory, { recursive: true, force: true });
}
console.log('card Studio handoff V1/older bundle, exact identity, malformed query, binary bytes and closed fallback passed');
