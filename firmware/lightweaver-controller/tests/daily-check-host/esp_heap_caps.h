#pragma once
#include <cstdlib>
#define MALLOC_CAP_SPIRAM 1
#define MALLOC_CAP_INTERNAL 2
#define MALLOC_CAP_8BIT 4
extern size_t hostInternalFree;
extern long hostBlocks;
inline void* heap_caps_malloc(size_t bytes, uint32_t) { hostBlocks++; return std::malloc(bytes); }
inline void* heap_caps_calloc(size_t count, size_t size, uint32_t) { hostBlocks++; return std::calloc(count, size); }
inline void heap_caps_free(void* block) { if (block) hostBlocks--; std::free(block); }
inline size_t heap_caps_get_free_size(uint32_t) { return hostInternalFree; }
inline size_t heap_caps_get_largest_free_block(uint32_t) { return hostInternalFree / 2; }
