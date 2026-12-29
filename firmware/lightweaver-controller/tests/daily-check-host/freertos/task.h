#pragma once
// A task waits until the test runs it, and then runs to its end. Whenever it
// waits, the test gets the time: that is where the card's loop goes on.
#include "FreeRTOS.h"
extern void (*hostTask)(void*);
extern bool hostTaskRefused;
void hostTaskWaits(uint32_t ms);
inline int xTaskCreatePinnedToCore(void (*code)(void*), const char* name, uint32_t stack, void*, unsigned priority, void*, int core) {
  if (hostTaskRefused || hostTask || !name || stack < 8192 || priority != 1 || core != 0) return 0;
  hostTask = code; return pdPASS;
}
inline void vTaskDelay(uint32_t ms) { hostTaskWaits(ms); }
inline void vTaskDelete(void*) {}
