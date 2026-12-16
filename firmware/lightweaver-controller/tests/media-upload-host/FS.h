#pragma once
#include <map>
#include <memory>
#include <set>
#include <string>
#include "Arduino.h"
#define FILE_READ "r"
#define FILE_WRITE "w"
#define FILE_APPEND "a"
namespace fs {
using Files = std::map<std::string, std::string>;
// An in-memory file. Writes land in the filesystem at once, as after flush().
class File {
 public:
  File() = default;
  File(Files* files, const std::string& path, const std::string& mode) : files_(files), path_(path) {
    if (mode == FILE_WRITE) (*files)[path] = "";
    open_ = true;
  }
  File(Files* files, const std::string& folder) : files_(files), path_(folder), open_(true), folder_(true) {}
  explicit operator bool() const { return open_; }
  size_t size() const { return folder_ ? 0 : body().size(); }
  int available() const { return static_cast<int>(size() - at_); }
  size_t read(uint8_t* out, size_t count) {
    const size_t taken = std::min(count, body().size() - at_);
    std::memcpy(out, body().data() + at_, taken);
    at_ += taken;
    return taken;
  }
  bool seek(size_t at) { if (at > size()) return false; at_ = at; return true; }
  size_t write(const uint8_t* bytes, size_t count) {
    (*files_)[path_].append(reinterpret_cast<const char*>(bytes), count);
    return count;
  }
  void flush() {}
  void close() { open_ = false; }
  const char* name() const { return path_.c_str(); }
  bool isDirectory() const { return folder_; }
  File openNextFile() {
    const std::string prefix = path_ + "/";
    for (auto it = files_->upper_bound(last_.empty() ? prefix : last_); it != files_->end(); ++it) {
      if (it->first.compare(0, prefix.size(), prefix) != 0) continue;
      last_ = it->first;
      return File(files_, it->first, FILE_READ);
    }
    return File();
  }
 private:
  const std::string& body() const { return files_->at(path_); }
  Files* files_ = nullptr;
  std::string path_, last_;
  size_t at_ = 0;
  bool open_ = false, folder_ = false;
};
class FS {
 public:
  Files files;
  std::set<std::string> folders;
  bool exists(const char* path) const { return files.count(path) || folders.count(path); }
  bool mkdir(const char* path) { return folders.insert(path).second; }
  bool remove(const char* path) { return files.erase(path) > 0; }
  bool rename(const char* from, const char* to) {
    const auto found = files.find(from);
    if (found == files.end()) return false;
    const std::string body = found->second;
    files.erase(found);
    files[to] = body;
    return true;
  }
  File open(const char* path, const char* mode = FILE_READ) {
    if (folders.count(path)) return File(&files, std::string(path));
    if (std::string(mode) == FILE_READ && !files.count(path)) return File();
    return File(&files, path, mode);
  }
  File open(const String& path, const char* mode = FILE_READ) { return open(path.c_str(), mode); }
  size_t totalBytes() const { return 3538944U; }
  size_t usedBytes() const {
    size_t used = 0;
    for (const auto& file : files) used += file.second.size();
    return used;
  }
};
}  // namespace fs
using fs::File;
