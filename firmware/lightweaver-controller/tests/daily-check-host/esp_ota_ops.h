#pragma once
// The unused slot. Writes only count while a write is open.
#include <cstdint>
#include <string>
typedef int esp_err_t;
#define ESP_OK 0
#define OTA_WITH_SEQUENTIAL_WRITES 0xfffffffe
typedef uint32_t esp_ota_handle_t;
struct esp_partition_t { uint32_t address; uint32_t size; };
struct HostSlot { std::string bytes; bool open = false; int begun = 0, selected = 0; };
extern HostSlot hostSlot;
inline const esp_partition_t* esp_ota_get_next_update_partition(const void*) { static const esp_partition_t slot = {0x650000, 0x640000}; return &slot; }
inline esp_err_t esp_ota_begin(const esp_partition_t*, size_t, esp_ota_handle_t* out) { hostSlot.bytes.clear(); hostSlot.open = true; hostSlot.begun++; *out = 7; return ESP_OK; }
inline esp_err_t esp_ota_write(esp_ota_handle_t handle, const void* bytes, size_t count) {
  if (!hostSlot.open || handle != 7 || count > 4096) return -1;
  hostSlot.bytes.append(static_cast<const char*>(bytes), count); return ESP_OK;
}
inline esp_err_t esp_ota_abort(esp_ota_handle_t) { hostSlot.open = false; return ESP_OK; }
