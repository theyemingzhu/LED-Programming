// Host test for LwTable (LightweaverTable.h) and for RuntimeConfig's use of it.
#include <cassert>
#include <cstdint>
#include <cstdio>
#include <cstring>

#include "LightweaverTypes.h"

static int checks = 0;
#define CHECK(condition)                                                          \
  do {                                                                            \
    if (!(condition)) {                                                           \
      std::fprintf(stderr, "FAILED %s:%d  %s\n", __FILE__, __LINE__, #condition); \
      return false;                                                               \
    }                                                                             \
    checks++;                                                                     \
  } while (0)

struct Probe {
  static int alive;
  int value = 7;
  Probe() { alive++; }
  Probe(const Probe& o) : value(o.value) { alive++; }
  Probe& operator=(const Probe& o) = default;
  ~Probe() { alive--; }
};
int Probe::alive = 0;

static bool constructorAllocatesNothing() {
  LwTable<Probe, 8, 2> table;
  CHECK(!table.allocated());
  CHECK(table.capacity() == 0);
  CHECK(Probe::alive == 0);
  return true;
}

static bool ensureBuildsFullTableAndDestructorFreesIt() {
  {
    LwTable<Probe, 8, 2> table;
    CHECK(table.ensure());
    CHECK(table.capacity() == 8);
    CHECK(table.inPsram());
    CHECK(Probe::alive == 8);
    CHECK(table[3].value == 7);
    CHECK(table.ensure());  // second call keeps the same block
    CHECK(table.capacity() == 8);
    CHECK(Probe::alive == 8);
  }
  CHECK(Probe::alive == 0);
  return true;
}

static bool failedPsramFallsBackToTheSmallerTable() {
  lwTableSimulatePsramFailure = true;
  LwTable<Probe, 8, 2> table;
  CHECK(table.ensure());
  lwTableSimulatePsramFailure = false;
  CHECK(table.capacity() == 2);
  CHECK(!table.inPsram());
  CHECK(Probe::alive == 2);
  return true;
}

static bool outOfRangeIndexAnswersScratchNotMemory() {
  LwTable<Probe, 4, 2> table;
  CHECK(table.ensure());
  table[0].value = 11;
  Probe& beyond = table[200];
  beyond.value = 99;  // lands on the shared scratch element, not past the block
  CHECK(table[0].value == 11);
  CHECK(table[1].value == 7);
  const LwTable<Probe, 4, 2>& view = table;
  CHECK(&view[200] == &table[200]);
  return true;
}

static bool copyIsElementWiseAndMoveSwapsBlocks() {
  LwTable<Probe, 4, 2> a;
  CHECK(a.ensure());
  a[1].value = 21;
  LwTable<Probe, 4, 2> b(a);
  CHECK(b.capacity() == 4 && b[1].value == 21);
  CHECK(b.data() != a.data());
  b[1].value = 5;
  CHECK(a[1].value == 21);

  Probe* before = a.data();
  LwTable<Probe, 4, 2> c;
  c = std::move(a);
  CHECK(c.data() == before);
  CHECK(!a.allocated());
  CHECK(c[1].value == 21);

  // Assigning a bigger table to a fallback-size one rebuilds it at full size.
  lwTableSimulatePsramFailure = true;
  LwTable<Probe, 4, 2> small;
  CHECK(small.ensure());
  lwTableSimulatePsramFailure = false;
  CHECK(small.capacity() == 2);
  small = c;
  CHECK(small.capacity() == 4 && small[1].value == 21);
  return true;
}

static bool copyOfAnUnallocatedTableIsUnallocated() {
  LwTable<Probe, 4, 2> empty;
  LwTable<Probe, 4, 2> copy(empty);
  CHECK(!copy.allocated());
  LwTable<Probe, 4, 2> full;
  CHECK(full.ensure());
  full = empty;
  CHECK(!full.allocated());
  return true;
}

static bool runtimeConfigKeepsItsBigTablesOutOfLine() {
  RuntimeConfig config;
  CHECK(!config.looks.allocated());
  CHECK(lwEnsureConfigTables(config));
  CHECK(config.looks.capacity() == LW_MAX_LOOKS);
  CHECK(config.zoneSets.capacity() == LW_MAX_ZONE_SETS);
  config.looks[LW_MAX_LOOKS - 1].id = "last";
  CHECK(std::strcmp(config.looks[LW_MAX_LOOKS - 1].id.c_str(), "last") == 0);
  // The two tables are no longer part of the struct.
  CHECK(sizeof(RuntimeConfig) < sizeof(LookConfig) * LW_MAX_LOOKS / 2 + 24 * 1024);
  return true;
}

static bool savingMovesTheParseTemporaryIntoTheLiveConfig() {
  RuntimeConfig live;
  CHECK(lwEnsureConfigTables(live));
  RuntimeConfig* parsed = lwNewLarge<RuntimeConfig>();
  CHECK(parsed != nullptr);
  CHECK(lwEnsureConfigTables(*parsed));
  parsed->looks[0].id = "fresh";
  parsed->lookCount = 1;
  LookConfig* parsedBlock = parsed->looks.data();
  live = std::move(*parsed);
  lwDeleteLarge(parsed);
  CHECK(live.looks.data() == parsedBlock);  // moved, not copied
  CHECK(std::strcmp(live.looks[0].id.c_str(), "fresh") == 0);
  CHECK(live.lookCount == 1);
  return true;
}

static bool lowInternalHeapIsReportedByTheGuard() {
  CHECK(!lwInternalHeapLow());
  lwTableSimulateLowInternalHeap = true;
  CHECK(lwInternalHeapLow());
  lwTableSimulateLowInternalHeap = false;
  return true;
}

int main() {
  bool ok = constructorAllocatesNothing() && ensureBuildsFullTableAndDestructorFreesIt() &&
            failedPsramFallsBackToTheSmallerTable() && outOfRangeIndexAnswersScratchNotMemory() &&
            copyIsElementWiseAndMoveSwapsBlocks() && copyOfAnUnallocatedTableIsUnallocated() &&
            runtimeConfigKeepsItsBigTablesOutOfLine() &&
            savingMovesTheParseTemporaryIntoTheLiveConfig() && lowInternalHeapIsReportedByTheGuard();
  if (!ok) return 1;
  std::printf("runtime-table: %d checks passed\n", checks);
  return 0;
}
