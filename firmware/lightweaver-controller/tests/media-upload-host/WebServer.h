#pragma once
#include <map>
#include "Arduino.h"
enum HTTPMethod { HTTP_GET, HTTP_POST, HTTP_OPTIONS };
enum HTTPRawStatus { RAW_START, RAW_WRITE, RAW_END, RAW_ABORTED };
struct HTTPRaw { HTTPRawStatus status = RAW_START; size_t currentSize = 0; uint8_t buf[4096] = {}; };
struct HostClient { void stop() {} };
class WebServer;
class RequestHandler {
 public:
  virtual ~RequestHandler() = default;
  virtual bool canHandle(HTTPMethod, String) { return false; }
  virtual bool canUpload(String) { return false; }
  virtual bool canRaw(String) { return false; }
  virtual bool handle(WebServer&, HTTPMethod, String) { return false; }
  virtual void raw(WebServer&, String, HTTPRaw&) {}
};
class WebServer {
 public:
  RequestHandler* handler = nullptr;
  int status = 0;
  String body;
  std::map<std::string, String> requestHeaders;
  HTTPMethod verb = HTTP_POST;
  HTTPMethod method() const { return verb; }
  void route(const char* uri) { uri_ = uri; }
  bool hasHeader(const char* name) const { return requestHeaders.count(name) != 0; }
  // One POST exactly as the card's web server delivers it: raw start, raw
  // write, raw end, then the handler.
  void post(const String& uri, const std::string& request) {
    uri_ = uri; contentLength_ = request.size(); status = 0; body = String();
    HTTPRaw raw;
    handler->raw(*this, uri, raw);
    raw.status = RAW_WRITE; raw.currentSize = request.size();
    std::memcpy(raw.buf, request.data(), std::min(request.size(), sizeof(raw.buf)));
    handler->raw(*this, uri, raw);
    raw.status = RAW_END;
    handler->raw(*this, uri, raw);
    handler->handle(*this, HTTP_POST, uri);
  }
  void addHandler(RequestHandler* value) { handler = value; }
  void on(const char*, HTTPMethod, void (*)()) {}
  String uri() const { return uri_; }
  String header(const char* name) const {
    const auto found = requestHeaders.find(name);
    if (found != requestHeaders.end()) return found->second;
    return std::string(name) == "Origin" ? "https://led.mandalacodes.com" : "";
  }
  String hostHeader() const { return "lightweaver.local"; }
  size_t clientContentLength() const { return contentLength_; }
  HostClient client() { return HostClient(); }
  void sendHeader(const char*, const String&) {}
  void send(int code, const char*, const String& text) { status = code; body = text; }
 private:
  String uri_;
  size_t contentLength_ = 0;
};
