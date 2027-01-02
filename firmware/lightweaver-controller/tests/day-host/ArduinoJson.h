#pragma once
// The few parts of ArduinoJson that LightweaverDay.cpp uses, over a small tree.
#include "Arduino.h"
#include <memory>
#include <type_traits>
struct Node {
  enum Kind { Null, Bool, Whole, Real, Text, Object, Array } kind = Null;
  bool flag = false; int64_t whole = 0; double real = 0; std::string text;
  std::map<std::string, std::shared_ptr<Node>> fields; std::vector<std::shared_ptr<Node>> items;
};
struct JsonVariantConst;
using JsonObjectConst = JsonVariantConst;
using JsonArrayConst = JsonVariantConst;
struct JsonVariantConst {
  std::shared_ptr<Node> node = std::make_shared<Node>();
  JsonVariantConst() = default;
  JsonVariantConst(std::shared_ptr<Node> from) : node(std::move(from)) {}
  JsonVariantConst operator[](const char* key) const {
    const auto found = node->fields.find(key);
    return found == node->fields.end() ? JsonVariantConst() : JsonVariantConst(found->second);
  }
  JsonVariantConst operator[](int i) const { return node->items[size_t(i)]; }
  bool isNull() const { return node->kind == Node::Null; }
  size_t size() const { return node->items.size(); }
  struct It { const JsonVariantConst* of; size_t i; JsonVariantConst operator*() const { return (*of)[int(i)]; } It& operator++() { i++; return *this; } bool operator!=(const It& o) const { return i != o.i; } };
  It begin() const { return {this, 0}; }
  It end() const { return {this, size()}; }
  template <class T> bool is() const {
    if constexpr (std::is_same_v<T, bool>) return node->kind == Node::Bool;
    else return node->kind == Node::Whole && node->whole >= std::numeric_limits<T>::min() && node->whole <= std::numeric_limits<T>::max();
  }
  template <class T> T as() const {
    if constexpr (std::is_same_v<T, JsonVariantConst>) return *this;
    else if constexpr (std::is_same_v<T, bool>) return node->flag;
    else if constexpr (std::is_same_v<T, const char*>) return node->kind == Node::Text ? node->text.c_str() : nullptr;
    else return T(node->whole);
  }
};
struct JsonObject {
  std::shared_ptr<Node> node = std::make_shared<Node>();
  JsonObject operator[](const char* key) {
    node->kind = Node::Object;
    auto& slot = node->fields[key];
    if (!slot) slot = std::make_shared<Node>();
    return {slot};
  }
  template <class T> JsonObject to() { *node = Node{}; node->kind = Node::Object; return *this; }
  void operator=(bool v) { node->kind = Node::Bool; node->flag = v; }
  void operator=(int v) { node->kind = Node::Whole; node->whole = v; }
  void operator=(uint8_t v) { *this = int(v); }
  void operator=(int64_t v) { node->kind = Node::Whole; node->whole = v; }
  void operator=(double v) { node->kind = Node::Real; node->real = v; }
  void operator=(const char* v) { node->kind = Node::Text; node->text = v; }
  void operator=(std::nullptr_t) { *node = Node{}; }
  void operator=(std::initializer_list<std::pair<int64_t, int>> pairs) {
    node->kind = Node::Array;
    for (const auto& pair : pairs) {
      auto entry = std::make_shared<Node>(); entry->kind = Node::Array;
      for (int64_t v : {pair.first, int64_t(pair.second)}) { auto n = std::make_shared<Node>(); n->kind = Node::Whole; n->whole = v; entry->items.push_back(n); }
      node->items.push_back(entry);
    }
  }
  operator JsonVariantConst() const { return JsonVariantConst(node); }
};
using JsonDocument = JsonObject;
