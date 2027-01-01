#include <cassert>
#include <cstring>
#include <initializer_list>
#include "LightweaverControllerLease.h"

using namespace lightweaver;
static const char* first = "first-window-01234567";
static const char* second = "second-window-890123";

int main() {
  ControllerLease sky, spirit;
  ControllerRequest a{"claim", first, 0, "Stage PC", "Patterns", -1, "Tree · Evening"};
  ControllerRequest b{"claim", second, 0, "Desk", "All", -1, nullptr};
  using R = ControllerResult;
  auto direct = [&](const char* key, uint32_t epoch, bool exact = true) {
    return sky.admit(true, key, epoch, exact, false, false);
  };
  assert(sky.admit(false, "", 0, false, false, false) == R::Accepted);
  assert(direct(first, 0) == R::Changed);
  assert(sky.change(a, 10, false, false) == R::BindingChanged);
  assert(sky.change(a, 10, true, true) == R::Busy);
  assert(!sky.active() && sky.generation() == 0);
  for (const char* bad : {"", "short", "control\ncredential1234567", "malformed key 1234567"}) {
    auto invalid = a; invalid.id = bad;
    assert(sky.change(invalid, 10, true, false) == R::Invalid);
  }
  auto unsafe = a; unsafe.label = "one\ntwo";
  assert(sky.change(unsafe, 10, true, false) == R::Invalid);
  assert(sky.change(a, 10, true, false) == R::Accepted);
  for (const char* bad : {first, "bad\xC2\x85", "\xED\xA0\x80", "\xE0\x9F\x80",
                          "\xF0\x80\x80\x80", "\xF4\x90\x80\x80", "\xF5\x80\x80\x80"}) {
    auto invalid = a; invalid.action = "renew"; invalid.source = bad; invalid.generation = 1;
    assert(sky.change(invalid, 11, true, false) == R::Invalid);
    assert(!strcmp(sky.source(), "Tree · Evening") && sky.remaining(11) == 14999);
  }
  assert(sky.active() && sky.generation() == 1 && strcmp(sky.label(), "Stage PC") == 0);
  assert(!spirit.active() && spirit.change(b, 10, true, false) == R::Accepted);
  assert(direct(first, 1) == R::Accepted && direct(first, 1, false) == R::BindingChanged);
  assert(direct(second, 1) == R::Held);
  assert(sky.admit(false, "", 0, false, false, false) == R::Held);
  assert(sky.change(b, 11, true, false) == R::Changed);
  b.generation = 1;
  assert(sky.change(b, 12, true, false) == R::Held);
  b.action = "renew";
  assert(sky.change(b, 12, true, false) == R::Held);
  b.action = "release";
  assert(sky.change(b, 12, true, false) == R::Held);
  a.action = "renew"; a.generation = 1; a.screen = "Wiring"; a.busy = 1;
  assert(sky.change(a, 10000, true, false) == R::Accepted);
  assert(sky.generation() == 1 && sky.remaining(10000) == 15000 && sky.reserved());
  assert(strcmp(sky.screen(), "Wiring") == 0);
  b.action = "take";
  assert(sky.change(b, 10001, true, false) == R::Busy);
  a.action = "release";
  assert(sky.change(a, 10001, true, true) == R::Busy);
  a.action = "renew"; a.busy = 0;
  assert(sky.change(a, 10002, true, true) == R::Accepted);
  assert(sky.change(b, 10003, true, true) == R::Busy);
  assert(sky.admit(true, first, 1, true, true, false) == R::Busy);
  assert(sky.admit(true, first, 1, true, true, true) == R::Accepted);
  assert(sky.change(b, 10003, false, false) == R::BindingChanged);
  assert(sky.change(b, 10004, true, false) == R::Accepted);
  assert(!*sky.source());
  assert(sky.generation() == 2 && direct(first, 1) == R::Changed && direct(second, 2) == R::Accepted);
  assert(sky.change(a, 10005, true, false) == R::Changed);
  a.action = "take"; a.generation = 2;
  assert(sky.change(a, 10006, true, false) == R::Accepted);
  assert(sky.generation() == 3 && direct(first, 1) == R::Changed);
  a.action = "release"; a.generation = 1;
  assert(sky.change(a, 10007, true, false) == R::Changed);
  assert(!sky.expire(25005, false));
  assert(!sky.expire(25006, true)); // firmware still owns a critical operation
  assert(sky.expire(25007, false));
  assert(!sky.active() && sky.generation() == 4 && direct(first, 3) == R::Changed);
  assert(!*sky.label() && !*sky.screen() && !*sky.source());
  assert(sky.admit(false, "", 0, false, true, false) == R::Busy);
  assert(sky.admit(false, "", 0, false, true, true) == R::Accepted);
  assert(sky.admit(true, first, 3, true, true, true) == R::Changed);
  b.generation = 4;
  assert(sky.change(b, 25008, true, false) == R::Changed); // a takeover never claims an idle card
  b.action = "claim";
  assert(sky.change(b, 25008, true, false) == R::Accepted);
  b.action = "release"; b.generation = 5;
  assert(sky.change(b, 25009, true, false) == R::Accepted && sky.generation() == 6);
  assert(sky.change(b, 25010, true, false) == R::Changed);
  assert(spirit.expire(25010, false));
  auto wrap = ControllerLease{};
  b.action = "claim"; b.generation = 0;
  assert(wrap.change(b, UINT32_MAX - 999, true, false) == R::Accepted);
  assert(wrap.remaining(1) == 13999);
  assert(!wrap.expire(13999, false) && wrap.expire(14000, false));
}
