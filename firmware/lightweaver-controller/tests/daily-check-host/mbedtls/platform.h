#pragma once
inline int mbedtls_platform_set_calloc_free(void* (*take)(size_t, size_t), void (*give)(void*)) {
  void* block = take(1, 9000); give(block); return block ? 0 : -1;
}
