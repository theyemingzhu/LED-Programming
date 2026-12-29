#pragma once
#include "../media-upload-host/esp_system.h"
enum esp_reset_reason_t { ESP_RST_POWERON = 1, ESP_RST_SW = 3, ESP_RST_PANIC = 4 };
extern esp_reset_reason_t hostResetReason;
inline esp_reset_reason_t esp_reset_reason() { return hostResetReason; }
